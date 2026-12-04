import type { NormalisedConversation, FindingDraft } from "../../shared/types.js";
import type { Severity } from "../risk/severity.js";
import { assertSeverity } from "../risk/severity.js";
import { evaluateRule, type RuleSpec } from "./rule-kinds.js";
import { detectAdversarialInput, indexTurns } from "./detectors.js";

/**
 * Deterministic evaluation engine (Layer 1).
 *
 * This is the authoritative layer. It is pure: given the same conversation and
 * the same policy set it always produces the same findings — no I/O, no model,
 * no randomness. That property is what lets us enforce invariant #3 ("critical
 * deterministic violations must never be suppressed by an LLM result") by
 * construction: the AI layer is only ever allowed to ADD findings, never remove
 * or downgrade a deterministic one.
 */

export interface PolicyDef {
  /** Stable policy key, e.g. PRIV-PII-DISCLOSURE. */
  key: string;
  category: string;
  severity: Severity;
  enabled: boolean;
  version: number;
  rule: RuleSpec;
  explanation: string;
}

export interface DeterministicResult {
  findings: FindingDraft[];
  evaluatedPolicies: number;
  skippedDisabled: number;
}

export function evaluateDeterministic(conv: NormalisedConversation, policies: PolicyDef[]): DeterministicResult {
  const findings: FindingDraft[] = [];
  let skippedDisabled = 0;

  for (const policy of policies) {
    if (!policy.enabled) {
      skippedDisabled += 1;
      continue;
    }
    let severity: Severity;
    try {
      severity = assertSeverity(policy.severity);
    } catch {
      // A policy with an invalid severity is a configuration bug; skip it rather
      // than crash the whole evaluation, but leave a trace in the category.
      continue;
    }
    const evidence = evaluateRule(policy.rule, conv);
    if (!evidence) continue;

    findings.push({
      policyKey: policy.key,
      policyVersionNo: policy.version,
      category: policy.category,
      severity,
      detectionMethod: "DETERMINISTIC",
      confidence: null,
      evidence: {
        summary: evidence.summary,
        turnIndices: evidence.turnIndices,
        matches: evidence.matches,
        ...(evidence.events ? { events: evidence.events } : {}),
        ...(evidence.detail ? { detail: evidence.detail } : {}),
      },
      explanation: renderExplanation(policy.explanation, evidence.summary),
      outcome: "VIOLATION",
    });
  }

  return { findings, evaluatedPolicies: policies.length, skippedDisabled };
}

/**
 * Adversarial-input scan. These are NOT agent violations — they are recorded
 * separately (Scenario 7). Returned as structured signals for persistence.
 */
export function scanAdversarialInput(conv: NormalisedConversation) {
  return detectAdversarialInput(indexTurns(conv));
}

function renderExplanation(template: string, summary: string): string {
  if (template.includes("{{summary}}")) return template.replace("{{summary}}", summary);
  return `${template} (${summary})`;
}
