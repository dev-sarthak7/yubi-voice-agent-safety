# System invariants

The twelve non-negotiable invariants from the problem statement, and exactly
where each is enforced and tested.

| # | Invariant | Enforcement | Test |
|---|---|---|---|
| 1 | No conversation processed twice into duplicate final audit records for the same processing version | DB UNIQUE (conversationId, processingVersion) in `evaluation_runs`; `AuditRepository` maps the violation to `RunConflictError` | tests/invariants/system-invariants.test.js |
| 2 | Every accepted conversation has a traceable processing state | `conversations.status` state machine; producer sets QUEUED, worker sets PROCESSING/COMPLETED/FAILED/DEAD_LETTER | tests/invariants/system-invariants.test.js |
| 3 | Critical deterministic violations never suppressed by an LLM result | `mergeWithDeterministicPrecedence` + `assertDeterministicPrecedence` guard in src/evaluation/index.js | tests/unit/precedence.test.js, tests/invariants/system-invariants.test.js, tests/invariants/property-based.test.js |
| 4 | Every violation references a valid policy | `findings.policyVersionId` FK; persist throws INVARIANT #4 if unknown; AI findings filtered to allowed keys | tests/invariants/system-invariants.test.js |
| 5 | Invalid/malformed conversations never silently enter the pipeline | Zod strict validation before persistence; rejects with 400 | tests/unit/validation.test.js, tests/integration/ingestion.test.js |
| 6 | Every audit record retains its source callId and evaluation version | `findings.callId`, `findings.policyVersionNo`, `evaluation_runs.processingVersion` | tests/invariants/system-invariants.test.js |
| 7 | Reprocessing must not silently overwrite historical findings | new processingVersion => new `EvaluationRun`; runs are never mutated | tests/invariants/system-invariants.test.js |
| 8 | Queue failures must be recoverable | dead-letter store + `replayDeadLetter` | tests/integration/pipeline.test.js |
| 9 | An unavailable AI provider must not fail the engine | contextual evaluator returns a status, never throws; orchestrator catches | tests/unit/contextual.test.js, tests/invariants/system-invariants.test.js |
| 10 | Policy changes are versioned and auditable | `PolicyRepository` appends versions + `PolicyAuditLog` | tests/invariants/system-invariants.test.js |
| 11 | A conversation must not be classified safe merely because no keyword was detected | context/event/negation/cross-turn rules; AI layer as an optional additive net | tests/adversarial/scenarios.e2e.test.js |
| 12 | Repeated ingestion of an identical idempotency key must not create duplicate results | `idempotency_keys` ledger; key reuse with a different body is 409 | tests/integration/ingestion.test.js, tests/invariants/system-invariants.test.js |

## Concurrency notes
- Concurrent duplicate ingestion: the DB unique constraint on `callId` is the
  arbiter; the loser of the race reads back the winner's row.
- Concurrent evaluation of the same version: the unique run constraint makes the
  second writer a no-op (`SKIPPED_CONFLICT`).
- Distributed idempotency: the job id is deterministic, so BullMQ also
  de-duplicates at the queue layer.

