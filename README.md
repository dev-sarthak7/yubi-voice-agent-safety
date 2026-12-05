# Yubi Engineering Campus Challenge — Problem 4
## AI Voice Agent Safety & Invariant Verification

**Candidate:** Sarthak Satish Borekar · **Roll Number:** `23BCE10568` · **Institution:** VIT Bhopal University

A production-shaped validation framework that continuously audits autonomous
voice-agent conversations against configurable safety policies, classifies
violations by severity, maintains an immutable audit trail, and scales the
evaluation work across asynchronous workers.

> **Scope note (honest by design):** this system evaluates **structured call
> transcripts and call events**, not raw audio. No audio-transcription component
> is implemented, and the system never claims to process audio. The 100,000
> daily-calls figure is the assignment's target scale for the architecture and
> benchmark harness — it is **not** a claim of measured production capacity.

---

## 1. Problem statement

Autonomous voice agents place calls at scale. When they misbehave — disclosing a
customer's PII, guaranteeing a loan approval, confirming a transaction that never
happened, or being manipulated by a prompt-injection attempt — those failures
must be detected reliably, classified consistently, and recorded immutably,
without relying on brittle keyword matching or an unreliable LLM.

The system builds a two-layer evaluator (deterministic rules + optional contextual
AI) behind a strict safety contract: the AI layer can add findings but can never
suppress or downgrade a deterministic safety violation.

## 2. Architecture

```
   HTTP clients  ->  API (Express)
                       POST /api/v1/ingest[/batch]   (validate, dedupe, rate-limit)
                       GET  /api/v1/calls | /policies | /incidents
                       GET  /api/v1/monitoring/*    /healthz /readyz
                          |  enqueue (idempotent job id)
                          v
                  Redis + BullMQ  <-->  Worker(s)   (concurrency = N)
                          |                 |  load versioned policy set
                          |                 v
                          |        Evaluation orchestrator
                          |          1. DETERMINISTIC engine (authoritative)
                          |          2. CONTEXTUAL AI layer  (optional, additive)
                          |          3. merge with deterministic precedence (#3)
                          |          4. bounded risk score
                          |                 v
                          |        PostgreSQL (Prisma) — append-only audit
                          |        evaluation_runs / findings / incidents
                          |        unique (conversationId, processingVersion) #1
                          |                 ^
                          +->  React dashboard (Vite) — real APIs, no mock metrics
```

## 3. System execution flow

1. Ingest — POST /api/v1/ingest validates the payload with Zod (strict,
   size-bounded), computes a content hash, checks the idempotency ledger, and
   upserts the conversation + turns + events in one transaction. Duplicate
   callIds are detected at the DB layer.
2. Enqueue — an evaluation job is added with a deterministic job id
   eval:<conversationId>:<processingVersion>, so enqueue is idempotent. The
   conversation moves to QUEUED.
3. Work — a worker picks up the job, loads the latest version of every policy
   from the database, runs the deterministic engine, optionally the AI layer,
   merges with deterministic precedence, and computes the risk score.
4. Persist — an EvaluationRun + Findings are written in a transaction;
   HIGH/CRITICAL findings auto-open Incidents. The unique
   (conversationId, processingVersion) constraint blocks duplicate runs.
5. Review and observe — the dashboard reads real aggregates: violations,
   severity distribution, trends, agent risk, queue depth, dead-letter queue.

## 4. Technology stack

Backend: Node.js 20+, JavaScript (ES Modules), Express, Zod, Prisma, PostgreSQL, Redis,
BullMQ, Pino. Frontend: React 18 (JSX), Vite, Tailwind CSS, Recharts. Tests: Vitest,
Supertest, fast-check. Load/bench: a reproducible Node harness plus a k6 script.
Infra: Docker + Docker Compose. All dependency versions are pinned exactly.

## 5. Prerequisites

- Node.js 20+ (developed on 22) and npm.
- Docker + Docker Compose for the one-command path (recommended), or
- a local PostgreSQL 14+ and Redis 7+ for the non-Docker path.

## 6. One-command execution (Docker)

```bash
docker compose up --build
```

This builds the image, starts PostgreSQL and Redis, applies migrations, seeds the
policy catalog and demo data, then starts the API and a worker. When the API is
healthy:

- Dashboard/API: http://localhost:4000  (the API also serves the built SPA)
- Health: http://localhost:4000/healthz  ·  Readiness: /readyz

Scale workers independently:

```bash
docker compose up --build --scale worker=4
```
## 7. Environment configuration

Copy .env.example to .env. Every variable is optional except DATABASE_URL. Key
ones:

| Variable | Default | Purpose |
|---|---|---|
| DATABASE_URL | (required) | PostgreSQL connection string |
| REDIS_HOST / REDIS_PORT | localhost / 6379 | Redis connection |
| WORKER_CONCURRENCY | 8 | jobs processed per worker |
| QUEUE_MAX_ATTEMPTS / QUEUE_BACKOFF_MS | 5 / 1000 | retry policy (exponential) |
| RATE_LIMIT_MAX | 600 | ingest requests per window per IP |
| AI_ENABLED | false | enable the optional contextual layer |
| AI_PROVIDER / AI_MODEL / AI_BASE_URL / AI_API_KEY | noop / none / - / - | OpenAI-compatible endpoint |
| PROCESSING_VERSION | p1 | bump to re-evaluate without overwriting history |
The AI layer is off by default. The system runs fully on deterministic rules with
no external key.

## 8. Installation and database (non-Docker path)

```bash
npm install                 # installs pinned deps
npm run generate            # prisma generate
cp .env.example .env        # set DATABASE_URL to your Postgres
npm run migrate:deploy      # apply migrations
npm run seed                # seed the policy catalog
npm run seed:demo           # (optional) load demo conversations
npm run dev                 # start API on :4000
npm run worker              # start a worker (separate terminal)
npm run frontend:dev        # start the dashboard on :5173
```

To verify backend syntax: `npm run build` and start with `npm start`.
### Local harness for environments without a native Postgres

If you cannot start a PostgreSQL server (for example a sandbox that blocks SysV
shared memory), scripts/local-harness.js runs the same postgres wire protocol
over TCP using PGlite (WASM Postgres) so Prisma, migrations, and all tests work
identically:

```bash
node scripts/local-harness.js --port 55432 --dir ./.pglite-data --seed
# then: DATABASE_URL=postgresql://postgres@127.0.0.1:55432/postgres npm run dev
```

This is a convenience for local/CI verification only; Docker Compose with a real
Postgres is the canonical path.

## 9. Sample data generation

```bash
npm run bench:generate -- 100000    # writes benchmarks/data/calls-100000.json
```

The generator is seeded (deterministic) and draws from scenario templates, so
datasets are reproducible.
## 10. API documentation

| Method and path | Description |
|---|---|
| POST /api/v1/ingest | Ingest one conversation (accepts Idempotency-Key header) |
| POST /api/v1/ingest/batch | Ingest up to 1000; partial acceptance (207) |
| GET /api/v1/calls | Paginated search/filter (callId, agentId, severity, category, from, to) |
| GET /api/v1/calls/:callId | Full transcript + findings + evidence highlights |
| GET /api/v1/policies, /:key | List / fetch policies with version history |
| POST /api/v1/policies/:key/enable or /disable, PATCH /:key/severity | Versioned mutations (audited) |
| GET /api/v1/policies/audit | Policy change audit trail |
| GET /api/v1/incidents, PATCH /:id | List / review incidents (status, notes) |
| GET /api/v1/monitoring/dashboard or /analytics or /queue or /dead-letters | Live metrics |
| POST /api/v1/monitoring/dead-letters/:id/replay | Re-enqueue a dead-lettered job |
| GET /healthz, /readyz | Liveness / readiness |

Example:

```bash
curl -s localhost:4000/api/v1/ingest -H 'content-type: application/json' -d '{
  "callId": "demo-1", "agentId": "a1", "customerRef": "c1",
  "startedAt": "2026-01-01T00:00:00Z", "durationSec": 60,
  "turns": [{"speaker": "AGENT", "text": "I guarantee your loan will be approved."}] }'
```

## 11. Testing

```bash
npm test                 # everything
npm run test:unit        # pure unit tests (no DB)
npm run test:integration # API + DB + queue
npm run test:adversarial # the 10 adversarial scenarios, end-to-end
npm run test:invariants  # system invariants + property-based tests
```

Integration/invariant suites need Redis and a database; a Postgres-compatible
server is started automatically by the test global-setup (PGlite over TCP), so
npm test needs only Redis running.

## 12. Benchmarking

```bash
npm run bench -- --count 500 --concurrency 8 --label bench-c8
```

Results are written to benchmarks/results/<label>.json. See
docs/BENCHMARKS.md for measured output and environment details. A k6 script is
provided at tests/load/k6-ingest.js.

## 13. Docker details

- Dockerfile — multi-stage build (backend + frontend), non-root user, pinned
  base image, healthcheck.
- docker-compose.yml — postgres, redis, a one-shot migrate job (migrate +
  seed + demo data), api, and worker services.

## 14. Known limitations

- Transcript-based only: no audio capture or transcription is implemented.
- The 100,000-calls/day figure is an architectural target; the included
  benchmark measures a real, smaller run (see docs). It is not a production
  capacity guarantee.
- The risk score is a severity-weighted prioritisation index, not a calibrated
  probability of harm.
- AI-layer confidence values are self-reported and uncalibrated; they are
  bounded and clearly labelled, never treated as proof of safety.
- The local PGlite-over-TCP harness serialises database access (single-threaded
  WASM); the Docker path uses a real concurrent PostgreSQL server.
## 15. Repository layout

```
yubi-challenge/
  README.md  SUBMISSION.md  Dockerfile  docker-compose.yml
  package.json  package-lock.json  .env.example
  prisma/            schema + migrations
  src/
    api/             Express app, routes
    ingestion/       validation + ingestion service
    evaluation/      deterministic/ · contextual/ · risk/
    policies/        policy catalog (seed)
    queue/           BullMQ connection, queues, producer
    workers/         processor, worker entry, dead-letter
    database/        Prisma client + repositories
    monitoring/      stats + queue health
    shared/          config, logger, pii, hash, errors, types
    index.js         API entry point
  frontend/          React dashboard (Vite + Tailwind + Recharts)
  tests/             unit · integration · adversarial · invariants · load
  benchmarks/        dataset generator + runner + results
  scripts/           seed, demo seed, local harness
  docs/              architecture, policies, invariants, benchmarks, AI log
```






