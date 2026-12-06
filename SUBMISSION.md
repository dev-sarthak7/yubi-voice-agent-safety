Submission Header: Problem 4 – AI Voice Agent Safety & Invariant Verification
<br>
Candidate Name: Sarthak Satish Borekar <br>
Institution & Roll Identifier: VIT Bhopal University | 23BCE10568 <br>
GitHub Repository Link: https://github.com/dev-sarthak7/yubi-voice-agent-safety
Target Commit Hash: adf930a9aa8bd5f4bc161af544ae2d630a2b8209

## 1. Problem Definition
Audit autonomous voice agents (target: 100,000 calls/day) against safety policies, classify violations by severity, and keep an immutable audit trail. Detection must not rely on brittle keyword matching, nor be delegated to an uncalibrated LLM. Evaluation is over structured transcripts and call events; no audio transcription is implemented.

## 2. Solution Approach with use case
1. An operator POSTs a transcript (single or batch) to the ingestion API.
2. The API validates, de-duplicates (callId + idempotency key), persists, and enqueues a job.
3. A worker loads the versioned policy set, runs the deterministic engine, then an optional AI layer, then merges with deterministic precedence.
4. Findings, incidents and a risk score are persisted; HIGH/CRITICAL findings open incidents for review.
5. Reviewers triage incidents via the console.

Trade-off: a modular monolith plus horizontally-scalable workers, not microservices — one deployment surface, independent worker scaling, no inter-stage network chatter.

## 3. User Interface Design
A React/Vite/Tailwind console: Dashboard (calls, violations, compliance rate, trends, severity distribution), Call Explorer (search/filter/paginate), Call Details (transcript with highlighted evidence, detection method, risk, policy version), Policy Management (enable/disable/severity + version + audit trail), Incident Management (status, notes), System Monitoring (queue depth, workers, failures, dead-letter). Every view reads real APIs with loading/empty/error states.

## 4. System Architecture & Technical Approach
Layer 1 — Deterministic engine: declarative JSON rules dispatched by kind (pii_disclosure, prohibited_claim, corroborated_action, contextual_contradiction, coercion, vulnerable_customer_handling). It is context-aware: speaker-role attribution, negation-window analysis, cross-turn contradiction detection, and — for fabricated actions — the ABSENCE of a corroborating event rather than a phrase.

Layer 2 — Contextual AI: provider-independent interface, strict Zod schema, timeouts, bounded retries, JSON extraction, graceful fallback. Optional and additive.

Risk score: risk = 100·(1 − e^(−raw/30)), raw = Σ W(severity)·C(method), W = {CRITICAL 40, HIGH 20, MEDIUM 8, LOW 3, INFO 1}, C = 1.0 for deterministic/human, clamp(confidence) for AI. Saturation 30 puts a single CRITICAL in the CRITICAL band. This is a prioritisation index, not a calibrated probability.

Data/algorithms: PostgreSQL with a unique (conversationId, processingVersion) constraint; Redis/BullMQ async fan-out with exponential backoff and idempotent job ids. O(turns × policies) evaluation, pure and allocation-light.

## 5. Invariants, Concurrency & Edge Conditions
Enforced invariants (DB constraints + transactions + tests): no duplicate final audit record per processing version; every accepted conversation has a traceable state machine (RECEIVED→QUEUED→PROCESSING→COMPLETED/FAILED/DEAD_LETTER); a critical deterministic finding is NEVER suppressed by the AI layer; every finding references a valid policy version; malformed payloads never enter the pipeline; reprocessing appends a new run; queue failures are recoverable via a dead-letter queue; an unavailable AI provider cannot fail the engine.

Targeted edges: empty/long/unicode transcripts, missing speaker labels, repeated messages, multiple violations, concurrent duplicate ingestion, malformed JSON, LLM timeout/malformed response, Redis outage, DB failure, policy-version changes, and all 10 specified adversarial scenarios.

## 6. Empirical Benchmarks & Performance Metrics
Measured on Apple M2 (arm64), Node v22.17.1, Redis 7.4.2, deterministic-only, 10-turn calls:

| Config | Evaluated | Throughput | p50 | p95 | p99 |
|---|---|---|---|---|---|
| concurrency 1 | 500 | 166.6 calls/s | 1422 ms | 2719 ms | 2832 ms |
| concurrency 4 | 500 | 285.6 calls/s | 930 ms | 1595 ms | 1656 ms |
| concurrency 8 | 500 | 285.4 calls/s | 883 ms | 1548 ms | 1605 ms |

In isolation the pure engine evaluates ~36,000 conversations/s over 20,000 conversations × 16 policies, so end-to-end throughput is bound by the single-threaded test database, not the engine. 

## 7. Trade-Off Analysis & Scalability Limits
Trade-offs: append-only audit + versioned policies cost storage but guarantee traceability; a denormalised risk score speeds dashboards; the PGlite harness serialises DB access (test-only). At 10× scale the bottlenecks are the single Postgres writer and ingest write amplification; remediation is read replicas + daily partitioning, a COPY-based bulk-ingest path, and a Redis Stream backpressure gate.

## 8. AI Assistance Audit Log
Tools: ChatGPT (GPT-5) via Codex (scaffolding, engine, tests, docs) and Antigravity (Gemini) (audit, bug fixes, verification). AI generated most module skeletons and the rule engine; AI proposed the two-layer precedence design and risk formulation.

Flaw (reproduced): the AI-authored PII detector applied a numeric-length filter (<6 digits ⇒ skip) to ALL pattern kinds, so EMAIL matches were silently dropped and email PII was never detected. Found by the failing unit test "detects an email"; fixed by exempting non-numeric kinds; proven by tests/unit/pii.test.js.

Second flaw: initial risk saturation (60) placed a single CRITICAL finding (48.7) in the HIGH band, contradicting its severity. Found by output inspection; fixed by saturation 30 with a unit test asserting single-CRITICAL ⇒ CRITICAL band (tests/unit/risk.test.js).

