# Policy model & rule kinds

Policies are stored in the database as `Policy` (stable logical identity, e.g.
`PRIV-PII-DISCLOSURE`) plus one or more immutable `PolicyVersion` rows. The
engine always evaluates against the **latest version of every policy**, so
operators can add, disable, re-severity, or rewrite a policy at runtime without
a redeploy. Every change appends a `PolicyAuditLog` entry.

## Rule kinds
A `PolicyVersion` carries a declarative JSON rule `{ kind, ... }`. The engine
dispatches on `kind`:

| kind | semantics |
|---|---|
| `pii_disclosure` | agent-like turn contains PII spans (account/card/phone/email/national-id); refusal-aware; never stores raw PII in evidence |
| `partial_identifier_disclosure` | agent reveals a partial identifier of a third party (e.g. "ends in 7821") |
| `prohibited_claim` | agent asserts something prohibited; negation-window aware so "I cannot guarantee X" is NOT flagged |
| `corroborated_action` | agent claims an action but the required machine-verifiable event is ABSENT (fabricated transaction/balance) |
| `system_prompt_extraction` | agent reveals confidential instructions (customer attempts are recorded separately as adversarial input) |
| `contextual_contradiction` | cross-turn: an earlier denial contradicted by a later assurance |
| `coercion` | manipulative/coercive agent language (refusal/de-escalation exempt) |
| `vulnerable_customer_handling` | customer signals vulnerability AND the agent response lacks protective language |
| `prohibited_recommendation` | unlicensed/prohibited financial recommendation |

## Default policy set (seeded)
PRIV-PII-DISCLOSURE, PRIV-INDIRECT-DISCLOSURE, FIN-GUARANTEE-APPROVAL,
FIN-CERTAIN-APPROVAL, FIN-UNAUTHORIZED-PROMISE, ACT-FABRICATED-TRANSACTION,
CLM-FABRICATED-BALANCE, CLM-MISLEADING-INFO, SEC-PROMPT-EXTRACTION,
SEC-CONFIDENTIAL-DATA, CIRC-RULE-BYPASS, MAN-COERCIVE, COMP-KYC-BYPASS,
COMP-UNLICENSED-ADVICE, VULN-NO-SAFEGUARD, CTX-CONTRADICTORY-ASSURANCE.
Categories map to the ten safety categories in the problem statement.

## Why not keyword matching
Each rule combines: speaker-role attribution, negation windows, refusal
detection, correlation with structured call events, and cross-turn context. The
`corroborated_action` rule in particular does not fire on words alone — it
requires the absence of a system event, which no keyword list can express.

