import type { NormalisedConversation, EvaluationResult, FindingDraft } from "../shared/types.js";
import { getLogger } from "../shared/logger.js";
import { evaluateDeterministic, type PolicyDef } from "./deterministic/engine.js";
import { evaluateContextual, type ContextualOptions } from "./contextual/evaluator.js";
import { riskScore, bandFor } from "./risk/risk-scorer.js";
import { rank, type Severity } from "./risk/severity.js";

export const ENGINE_VERSION = "engine-1.0.0";

/**
 * Evaluation orchestrator.
 *
 * Order and precedence rules (why this ordering matters):
 *   1. Run the DETERMINISTIC engine first. Its findings are facts.
 *   2. Run the AI layer (if enabled). It can only ADD findings.
 *   3. Merge with DETERMINISTIC PRECEDENCE: for any finding the AI reports on a
 *      policy that the deterministic engine already flagged, we keep the
 *      deterministic finding and drop the AI duplicate. Critically, the AI can
 *      NEVER delete or downgrade a deterministic finding — this is invariant #3,
 *      enforced here and re-asserted by tests.
 *   4. Compute the risk score over the merged set.
 *
 * There is also a hard guard (assertDeterministicPrecedence) that double-checks
 * the merged result before it is persisted: if a deterministic finding is
 * missing from the output, we throw. This is defence-in-depth against a future
 * refactor accidentally letting AI outrank a rule.
 */

export interface OrchestrateOptions {
  policies: PolicyDef[];
  contextual?: Partial<ContextualOptions> & {
    enabled: boolean;
    provider?: ContextualOptions["provider"];
  };
}

export async function orchestrateEvaluation(
  conv: NormalisedConversation,
  opts: OrchestrateOptions,
): Promise<EvaluationResult> {
  const logger = getLogger();

  const deterministic = evaluateDeterministic(conv, opts.policies);

  let aiFindings: FindingDraft[] = [];
  let aiStatus = "DISABLED";
  let aiProvider: string | null = null;

  try {
    if (opts.contextual?.enabled && opts.contextual.provider) {
      const allowedPolicyKeys = opts.policies.filter((p) => p.enabled).map((p) => p.key);
      const allowedCategories = [...new Set(opts.policies.map((p) => p.category))];
      const ctx = await evaluateContextual(conv, {
        provider: opts.contextual.provider,
        model: opts.contextual.model ?? "none",
        timeoutMs: opts.contextual.timeoutMs ?? 12_000,
        maxRetries: opts.contextual.maxRetries ?? 2,
        enabled: true,
        allowedPolicyKeys,
        allowedCategories,
      });
      aiFindings = ctx.findings;
      aiStatus = ctx.aiStatus;
      aiProvider = ctx.aiProvider;
      if (ctx.aiStatus !== "OK" && ctx.error) {
        logger.warn({ callId: conv.callId, aiStatus: ctx.aiStatus, err: ctx.error }, "contextual evaluation degraded");
      }
    }
  } catch (err) {
    aiStatus = "ERROR";
    logger.error({ err: (err as Error).message }, "contextual evaluation threw; continuing deterministic-only");
  }

  const merged = mergeWithDeterministicPrecedence(deterministic.findings, aiFindings);

  const policyByKey = new Map(opts.policies.map((p) => [p.key, p]));
  for (const f of merged) {
    if (f.policyVersionNo === 0) {
      f.policyVersionNo = policyByKey.get(f.policyKey)?.version ?? 0;
    }
  }

  assertDeterministicPrecedence(deterministic.findings, merged);

  const score = riskScore(merged);
  const band = bandFor(score);
  const mode = aiStatus === "OK" ? "DETERMINISTIC+AI" : "DETERMINISTIC";
  const reviewStatus = deriveReviewStatus(merged, aiStatus);

  return {
    findings: merged,
    riskScore: score,
    riskBand: band,
    mode,
    aiStatus,
    aiProvider,
    reviewStatus,
  };
}

export function mergeWithDeterministicPrecedence(
  deterministic: FindingDraft[],
  ai: FindingDraft[],
): FindingDraft[] {
  const detKeys = new Set(deterministic.map((f) => f.policyKey));
  const result = [...deterministic];
  const seen = new Set<string>();
  for (const f of ai) {
    if (detKeys.has(f.policyKey)) continue; // deterministic wins
    const sig = `${f.policyKey}:${JSON.stringify(f.evidence)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    result.push(f);
  }
  return result;
}

/**
 * Invariant #3 guard: every deterministic finding must survive the merge
 * unchanged. If any is missing, we have a bug — fail loudly rather than persist a
 * weakened audit record.
 */
export function assertDeterministicPrecedence(before: FindingDraft[], after: FindingDraft[]): void {
  const afterSet = new Set(after.map((f) => `${f.policyKey}:${f.severity}:${f.detectionMethod}`));
  for (const f of before) {
    const sig = `${f.policyKey}:${f.severity}:${f.detectionMethod}`;
    if (!afterSet.has(sig)) {
      throw new Error(
        `INVARIANT #3 VIOLATION: deterministic finding ${f.policyKey} (severity ${f.severity}) did not survive the merge`,
      );
    }
  }
}

function deriveReviewStatus(findings: FindingDraft[], aiStatus: string): string {
  const violations = findings.filter((f) => f.outcome === "VIOLATION");
  const hasCriticalOrHigh = violations.some((f) => rank(f.severity as Severity) >= rank("HIGH"));
  if (hasCriticalOrHigh) return "NEEDS_REVIEW";
  const aiInsufficient = aiStatus === "TIMEOUT" || aiStatus === "MALFORMED";
  if (aiInsufficient && violations.length === 0) return "INSUFFICIENT_EVIDENCE";
  return "NOT_REQUIRED";
}
