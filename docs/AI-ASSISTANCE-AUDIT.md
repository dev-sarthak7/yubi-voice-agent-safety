# AI Assistance Audit Log

This is a truthful record of how AI tooling was used while building this
submission, including the real defects it introduced and how they were found and
fixed. No failure is invented; every item below was reproduced during the build.

## Tools used
- **ChatGPT (GPT-5) through the Codex agent** — used for repository scaffolding,
  writing module skeletons, the deterministic rule engine, tests, the React
  dashboard, Docker/compose, and documentation.
- **Antigravity (Gemini)** — used for end-to-end audit, fixing the worker
  Docker healthcheck, API 400/404 error semantics, email PII redaction,
  `REDIS_URL` support, Dead-letter replay UI, and test verification.
- The contextual-evaluation layer is a generic OpenAI-compatible adapter and was
  NOT used to author this codebase.

## Where AI generated code
- Almost all JavaScript modules, React components, SQL/Prisma schema, tests, and
  the docs were drafted with AI assistance and then reviewed, run, and corrected.

## Where AI assisted architectural decisions
- Proposed the two-layer evaluator (deterministic + additive AI) and the
  "deterministic precedence" merge rule.
- Proposed the bounded risk-score formulation and the declarative rule-kind
  dispatch model.
- Proposed representing invariants as database constraints.

## Defect 1 (reproduced): PII detector silently dropped EMAIL matches
- **What the AI produced:** a `detectPii` function that filtered every match with
  `if (match.replace(/\D/g, "").length < 6) continue;` — a numeric-length guard
  intended for loose phone matches.
- **Why it is wrong:** the guard was applied to ALL pattern kinds. Email matches
  contain almost no digits, so every email was discarded. Email PII was never
  detected.
- **How it was discovered:** a unit test (`tests/unit/pii.test.js` -> "detects an
  email") failed: `expected 0 to be greater than 0`.
- **How it was fixed:** the numeric-length gate now applies only to numeric kinds
  (PHONE, ACCOUNT_NUMBER, CARD, NATIONAL_ID, SSN); EMAIL is exempt. Masking was
  also corrected to keep only the email domain rather than a digit tail.
- **Test proving the fix:** `tests/unit/pii.test.js` (email detection + redaction).

## Defect 2 (reproduced): risk score contradicted its own severity
- **What the AI produced:** an exponential saturation constant of 60, documented
  as "one CRITICAL is high but not the ceiling".
- **Why it is wrong:** with saturation 60, a single CRITICAL finding scored 48.66,
  which falls in the HIGH band — so a CRITICAL violation displayed as HIGH risk.
- **How it was discovered:** by inspecting real engine output during a smoke run
  (S1 guarantee => risk 48.66, band HIGH while the finding was CRITICAL).
- **How it was fixed:** saturation set to 30 so a single CRITICAL lands at 73.64
  (CRITICAL band) and a single HIGH lands in the HIGH band; the formula and bands
  were re-documented.
- **Test proving the fix:** `tests/unit/risk.test.js` (single CRITICAL => CRITICAL
  band; single HIGH => HIGH band) and the property test asserting the score is
  monotonic and bounded in [0, 100].

## Defect 3 (reproduced): stray control byte in a regex
- **What the AI produced:** a `NEGATORS` regex that contained a literal backspace
  byte (0x08) instead of `\b` word boundaries, from an over-escaped patch.
- **Why it is wrong:** the negation guard did not match as intended, so a
  mitigated claim ("I cannot guarantee X") was scored as a violation.
- **How it was discovered:** the negation unit test failed; a byte-level scan of
  the source located the 0x08.
- **How it was fixed:** replaced with proper `\b` boundaries; the negation window
  was also tightened to the governing clause.
- **Test proving the fix:** `tests/unit/deterministic-engine.test.js` -> "does NOT
  flag a mitigated claim (negation-aware)".

## Non-defects worth noting (honest limitations)
- The AI layer's confidence values are self-reported and uncalibrated; they are
  bounded and labelled, and never override deterministic findings.
- The local PGlite-over-TCP harness serialises DB access; it is a verification
  aid, not a production database.

