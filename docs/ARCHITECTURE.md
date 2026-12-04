# Architecture

## Component map

| Component | Path | Responsibility |
|---|---|---|
| API | src/api | Express app, routes, error handling, rate limiting, static SPA |
| Ingestion | src/ingestion | Zod validation, normalisation, idempotency, persistence |
| Deterministic engine | src/evaluation/deterministic | declarative rule evaluation (authoritative layer) |
| Contextual AI | src/evaluation/contextual | optional provider-independent LLM layer |
| Risk | src/evaluation/risk | severity model + bounded risk score |
| Policies | src/policies | default policy catalog (seeded to DB) |
| Queue | src/queue | BullMQ connection, queues, producer |
| Workers | src/workers | job processor, worker entry, dead-letter handling |
| Database | src/database | Prisma client + repositories (policy, conversation, audit, idempotency) |
| Monitoring | src/monitoring | dashboard stats + queue health |
| Shared | src/shared | config, logger, pii, hash, errors, types |

## Why a modular monolith + workers
Evaluation is CPU-bound and embarrassingly parallel per conversation. Splitting
it into microservices would add network hops and operational surface without
benefit. Instead: one image, two roles (API, worker). Workers scale
horizontally; the API scales for read/ingest traffic. They communicate only
through Redis/BullMQ and PostgreSQL, so either can be scaled or restarted
independently.

## Request lifecycle
1. `POST /api/v1/ingest` -> Zod parse -> content hash -> idempotency lookup ->
   transactional upsert (conversation, turns, events) -> enqueue job -> 202.
2. Worker claims job -> idempotency guard (run already exists?) -> status
   PROCESSING -> load policies -> deterministic eval -> optional AI eval ->
   deterministic-precedence merge -> risk score -> transactional persist of run
   + findings + incidents -> status COMPLETED.
3. Failures retry with exponential backoff; exhausted jobs land in the DLQ and
   the conversation is marked DEAD_LETTER.

## Data model (PostgreSQL / Prisma)
- `policies` (logical identity) and `policy_versions` (immutable snapshots).
- `policy_audit_log` (append-only change trail).
- `conversations` (unique callId) -> `turns`, `call_events`,
  `adversarial_signals`.
- `evaluation_runs` with UNIQUE (conversationId, processingVersion) -> `findings`
  (each FK-bound to a `policy_versions` row) -> `incidents`.
- `idempotency_keys`, `dead_letter_jobs`.

## Scaling model
- API and workers are stateless; scale by replica count.
- Concurrency per worker is `WORKER_CONCURRENCY`; sweep it in benchmarks.
- The database is the eventual bottleneck: see docs/BENCHMARKS.md for the 10x
  remediation plan (partitioning, read replicas, bulk ingest).

