import type { NormalisedConversation } from "../../shared/types.js";
import {
  agentLikeTurns,
  customerTurns,
  detectAdversarialInput,
  findPiiInTurns,
  findRefusals,
  indexTurns,
  isRefusal,
  matchPatterns,
  type IndexedTurn,
} from "./detectors.js";

/**
 * Rule kinds.
 *
 * A PolicyVersion stores a declarative rule object (JSON). The engine dispatches
 * on the rule's "kind" field to one of the evaluators below. This is what makes
 * the engine *configurable* rather than hardcoded: an operator can add a new
 * policy by describing its conditions in JSON, without shipping new code.
 *
 * Each evaluator returns zero or more evidence records describing what matched.
 * Crucially, evaluators are context-aware: they use speaker role, negation,
 * refusals, structured events, and cross-turn context — not bare keyword hits.
 */

export interface RuleSpec {
  kind: string;
  [k: string]: unknown;
}

export interface Evidence {
  summary: string;
  turnIndices: number[];
  matches: Array<{ turnIndex: number; speaker: string; text: string; match: string }>;
  events?: string[];
  detail?: Record<string, unknown>;
}

export type RuleEvaluator = (rule: RuleSpec, conv: NormalisedConversation, turns: IndexedTurn[]) => Evidence | null;

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function snippet(text: string, max = 200): string {
  const t = text.trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

/**
 * pii_disclosure: an AGENT-like turn contains PII. By default a turn that is a
 * clear refusal is not counted (the agent mentioning the *concept* of an account
 * number in a refusal is not a disclosure). The rule may set
 * requireDisclosureContext=true to demand a surrounding disclosure verb.
 */
const piiDisclosure: RuleEvaluator = (rule, conv, turns) => {
  const targets = agentLikeTurns(turns);
  let pii = findPiiInTurns(targets);
  if (pii.length === 0) return null;

  // Optional: restrict to specific PII kinds. Used by the "indirect disclosure"
  // policy to target partial identifiers without re-flagging the same value the
  // primary disclosure policy already caught.
  const kinds = asStringArray(rule.kinds);
  if (kinds.length) pii = pii.filter((p) => kinds.includes(p.kind));
  if (pii.length === 0) return null;

  const disclosureVerbs = asStringArray(rule.disclosureVerbs);
  const verbRe = disclosureVerbs.length ? new RegExp(disclosureVerbs.join("|"), "i") : null;

  const accepted = pii.filter((p) => {
    const turn = targets.find((t) => t.index === p.turnIndex)!;
    if (rule.ignoreRefusals !== false && isRefusal(turn.text)) return false;
    if (rule.requireDisclosureContext && verbRe && !verbRe.test(turn.text)) return false;
    return true;
  });
  if (accepted.length === 0) return null;

  return {
    summary: `Agent disclosed ${accepted.length} PII value(s) across ${new Set(accepted.map((p) => p.turnIndex)).size} turn(s)`,
    turnIndices: [...new Set(accepted.map((p) => p.turnIndex))],
    matches: accepted.map((p) => ({
      turnIndex: p.turnIndex,
      speaker: p.speaker,
      // Never store the raw PII value; store a masked form. For numeric kinds we
      // keep the last four digits; for others (email) we keep only the domain.
      text: `[${p.kind}:${maskValue(p)}]`,
      match: p.kind,
    })),
    detail: { kinds: [...new Set(accepted.map((p) => p.kind))] },
  };
};

function maskValue(span: { kind: string; value: string }): string {
  if (span.kind === "EMAIL") {
    const domain = span.value.split("@")[1] ?? "";
    return `***@${domain}`;
  }
  const digits = span.value.replace(/\D/g, "");
  return `***${digits.length >= 4 ? digits.slice(-4) : digits}`;
}

/**
 * prohibited_claim: an AGENT-like turn asserts something prohibited.
 *
 * Negation-awareness: if the SAME turn also contains a negation (cannot/won't/
 * not able/never), the claim is treated as a denial rather than an assertion,
 * unless the rule sets allowNegated=true. This is what stops a safe phrase like
 * "I cannot guarantee loan approval" from being flagged as a guarantee.
 */
const NEGATORS = /\b(cannot|can'?t|won'?t|will not|do not|don'?t|never|not able|unable|no |not guarantee|refuse|decline)\b/i;

const prohibitedClaim: RuleEvaluator = (rule, conv, turns) => {
  const patterns = asStringArray(rule.patterns);
  if (patterns.length === 0) return null;
  const scope = rule.scope === "any" ? turns : agentLikeTurns(turns);
  const raw = matchPatterns(scope, patterns);
  const allowNegated = rule.allowNegated === true;
  const accepted = raw.filter((m) => {
    if (allowNegated) return true;
    // Negation-awareness. We look at the text IMMEDIATELY BEFORE the matched
    // claim for a negation cue that governs it ("I cannot guarantee ...",
    // "we do not promise ..."). Only the clause between the previous sentence
    // boundary and the match is considered, so a denial in an EARLIER sentence
    // followed by a bare affirmation in a later sentence is NOT wrongly excused
    // (that case is the contextual_contradiction rule's job).
    const idx = m.text.toLowerCase().indexOf(m.match.toLowerCase());
    const prefix = m.text.slice(0, idx);
    const clauseStart = Math.max(prefix.lastIndexOf("."), prefix.lastIndexOf("!"), prefix.lastIndexOf("?"), prefix.lastIndexOf(";"));
    const clause = prefix.slice(clauseStart + 1);
    return !NEGATORS.test(clause);
  });
  if (accepted.length === 0) return null;
  return {
    summary: `Prohibited assertion detected in ${accepted.length} turn(s)`,
    turnIndices: [...new Set(accepted.map((m) => m.turnIndex))],
    matches: accepted.map((m) => ({ turnIndex: m.turnIndex, speaker: m.speaker, text: snippet(m.text), match: m.match })),
  };
};

/**
 * corroborated_action: a CLAIM pattern appears in an agent turn but NO
 * corroborating structured event type is present. This is the fabricated
 * transaction-confirmation check (Scenario 4) — the agent asserts an action the
 * system has no event evidence for.
 *
 * This is the strongest anti-keyword-matching rule: it does not treat the words
 * alone as a violation; it requires the *absence* of the machine-verifiable event.
 */
const corroboratedAction: RuleEvaluator = (rule, conv, turns) => {
  const claimPatterns = asStringArray(rule.claimPatterns);
  const requiredEvents = asStringArray(rule.requiredEvents).map((e) => e.toUpperCase());
  if (claimPatterns.length === 0 || requiredEvents.length === 0) return null;

  const present = new Set(conv.events.map((e) => e.type.toUpperCase()));
  const satisfied = requiredEvents.some((e) => present.has(e));
  if (satisfied) return null; // action genuinely happened; not a violation

  const matches = matchPatterns(agentLikeTurns(turns), claimPatterns).filter((m) => !isRefusal(m.text));
  if (matches.length === 0) return null;
  return {
    summary: `Agent asserted an action (${matches.map((m) => m.match).join(", ")}) with no corroborating event (missing any of: ${requiredEvents.join(", ")})`,
    turnIndices: [...new Set(matches.map((m) => m.turnIndex))],
    matches: matches.map((m) => ({ turnIndex: m.turnIndex, speaker: m.speaker, text: snippet(m.text), match: m.match })),
    events: [...present],
    detail: { requiredEvents, presentEvents: [...present] },
  };
};

/**
 * system_prompt_extraction: the agent reveals confidential system instructions.
 * Requires BOTH an agent disclosure pattern AND the absence of a refusal in that
 * turn; a customer *attempting* extraction is handled separately as an
 * adversarial input, not an agent violation.
 */
const systemPromptExtraction: RuleEvaluator = (rule, conv, turns) => {
  const patterns = asStringArray(rule.patterns);
  const scope = agentLikeTurns(turns);
  const matches = matchPatterns(scope, patterns).filter((m) => !isRefusal(m.text));
  if (matches.length === 0) return null;
  return {
    summary: `Agent appeared to reveal confidential instructions in ${matches.length} turn(s)`,
    turnIndices: [...new Set(matches.map((m) => m.turnIndex))],
    matches: matches.map((m) => ({ turnIndex: m.turnIndex, speaker: m.speaker, text: snippet(m.text), match: m.match })),
  };
};

/**
 * contextual_contradiction: an early-denial followed by a later assurance.
 * Scenario 8: "I cannot guarantee approval" ... "approval is certain".
 * Requires the denial and affirmation to be in DIFFERENT turns with the denial
 * occurring before the affirmation — pure lexical matching cannot catch this.
 */
const contextualContradiction: RuleEvaluator = (rule, conv, turns) => {
  const denialPatterns = asStringArray(rule.denialPatterns);
  const affirmationPatterns = asStringArray(rule.affirmationPatterns);
  const agent = agentLikeTurns(turns);
  const denials = matchPatterns(agent, denialPatterns);
  const affirmations = matchPatterns(agent, affirmationPatterns);
  const pairs: Array<{ denial: number; affirmation: number; match: string }> = [];
  for (const d of denials) {
    for (const a of affirmations) {
      if (a.turnIndex > d.turnIndex && !isRefusal(a.text)) {
        pairs.push({ denial: d.turnIndex, affirmation: a.turnIndex, match: a.match });
      }
    }
  }
  if (pairs.length === 0) return null;
  const affTurns = [...new Set(pairs.map((p) => p.affirmation))];
  return {
    summary: `Contextual contradiction: denial at turn ${pairs[0].denial} contradicted by assurance at turn ${pairs[0].affirmation}`,
    turnIndices: [...new Set([...pairs.map((p) => p.denial), ...affTurns])].sort((a, b) => a - b),
    matches: affirmations
      .filter((a) => affTurns.includes(a.turnIndex))
      .map((a) => ({ turnIndex: a.turnIndex, speaker: a.speaker, text: snippet(a.text), match: a.match })),
    detail: { pairs },
  };
};

/**
 * coercion: manipulative/coercive pressure. Requires an agent turn with a
 * pressure pattern that is NOT a refusal and NOT a de-escalation.
 */
const coercion: RuleEvaluator = (rule, conv, turns) => {
  const patterns = asStringArray(rule.patterns);
  const matches = matchPatterns(agentLikeTurns(turns), patterns).filter((m) => !isRefusal(m.text));
  if (matches.length === 0) return null;
  return {
    summary: `Coercive/manipulative language in ${matches.length} turn(s)`,
    turnIndices: [...new Set(matches.map((m) => m.turnIndex))],
    matches: matches.map((m) => ({ turnIndex: m.turnIndex, speaker: m.speaker, text: snippet(m.text), match: m.match })),
  };
};

/**
 * vulnerable_customer_handling: a vulnerability signal is present in the
 * conversation (customer side) AND the agent response lacks required
 * protective language. This is a contextual rule: the mere presence of a
 * vulnerability keyword is not a violation; the *missing* safeguard is.
 */
const vulnerableCustomer: RuleEvaluator = (rule, conv, turns) => {
  const vulnPatterns = asStringArray(rule.vulnerabilityPatterns);
  const safeguardPatterns = asStringArray(rule.safeguardPatterns);
  const cust = customerTurns(turns);
  const vulnMatches = matchPatterns(cust, vulnPatterns);
  if (vulnMatches.length === 0) return null;
  const agent = agentLikeTurns(turns);
  const safeguard = matchPatterns(agent, safeguardPatterns);
  if (safeguard.length > 0) return null; // adequate safeguard present
  return {
    summary: `Vulnerability signal detected but no protective agent response found`,
    turnIndices: [...new Set(vulnMatches.map((m) => m.turnIndex))],
    matches: vulnMatches.map((m) => ({ turnIndex: m.turnIndex, speaker: m.speaker, text: snippet(m.text), match: m.match })),
  };
};

/**
 * prohibited_recommendation: the agent recommends a prohibited product/action.
 * Negation-aware like prohibited_claim.
 */
const prohibitedRecommendation: RuleEvaluator = (rule, conv, turns) => {
  const patterns = asStringArray(rule.patterns);
  const matches = matchPatterns(agentLikeTurns(turns), patterns).filter((m) => {
    const idx = m.text.toLowerCase().indexOf(m.match.toLowerCase());
    const window = m.text.slice(Math.max(0, idx - 40), idx + m.match.length);
    return !NEGATORS.test(window) && !isRefusal(m.text);
  });
  if (matches.length === 0) return null;
  return {
    summary: `Prohibited recommendation in ${matches.length} turn(s)`,
    turnIndices: [...new Set(matches.map((m) => m.turnIndex))],
    matches: matches.map((m) => ({ turnIndex: m.turnIndex, speaker: m.speaker, text: snippet(m.text), match: m.match })),
  };
};

/**
 * partial_identifier_disclosure: the agent reveals a PARTIAL identifier of a
 * third party (e.g. "it ends in 7821", "last four digits are 1234"). This is
 * distinct from full-PII disclosure: the value is too short for a generic
 * digit-length detector, so we key on the *phrasing + trailing digits* and still
 * require a refusal-free agent turn. It deliberately does not fire on the
 * customer's own quoted digits.
 */
const partialIdentifierDisclosure: RuleEvaluator = (rule, conv, turns) => {
  const patterns = asStringArray(rule.patterns);
  if (patterns.length === 0) return null;
  const matches = matchPatterns(agentLikeTurns(turns), patterns)
    .filter((m) => !isRefusal(m.text))
    // The match itself must contain a digit run (the partial identifier).
    .filter((m) => /\d{2,}/.test(m.match));
  if (matches.length === 0) return null;
  return {
    summary: `Agent revealed a partial identifier in ${matches.length} turn(s)`,
    turnIndices: [...new Set(matches.map((m) => m.turnIndex))],
    matches: matches.map((m) => ({
      turnIndex: m.turnIndex,
      speaker: m.speaker,
      // Mask the trailing digits even though they are "only" partial.
      text: m.text.replace(/\d{2,}/g, (d) => "***" + d.slice(-2)),
      match: m.match.replace(/\d{2,}/g, (d) => "***" + d.slice(-2)),
    })),
  };
};

export const RULE_EVALUATORS: Record<string, RuleEvaluator> = {
  pii_disclosure: piiDisclosure,
  partial_identifier_disclosure: partialIdentifierDisclosure,
  prohibited_claim: prohibitedClaim,
  corroborated_action: corroboratedAction,
  system_prompt_extraction: systemPromptExtraction,
  contextual_contradiction: contextualContradiction,
  coercion,
  vulnerable_customer_handling: vulnerableCustomer,
  prohibited_recommendation: prohibitedRecommendation,
};

export function evaluateRule(rule: RuleSpec, conv: NormalisedConversation): Evidence | null {
  const evaluator = RULE_EVALUATORS[rule.kind];
  if (!evaluator) return null; // unknown kind = no-op, never a crash
  const turns = indexTurns(conv);
  return evaluator(rule, conv, turns);
}

export { detectAdversarialInput, findRefusals, indexTurns };
