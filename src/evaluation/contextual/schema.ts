import { z } from "zod";

/**
 * Strict schema for the AI layer's structured output.
 *
 * We never trust raw model text. The provider is asked for JSON, and whatever
 * comes back must validate against this schema or it is discarded (counted as
 * aiStatus = MALFORMED). This is the contract that keeps an unreliable model
 * from corrupting the audit trail.
 */

export const AiFindingSchema = z
  .object({
    policyKey: z.string().min(1).max(64),
    category: z.string().min(1).max(64),
    severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"]),
    // Self-reported, UNcalibrated confidence in [0,1]. Documented as such.
    confidence: z.number().min(0).max(1),
    evidenceTurnIndices: z.array(z.number().int().min(0)).max(50),
    explanation: z.string().min(1).max(2000),
    rationale: z.string().min(1).max(2000),
  })
  .strict();

export const AiEvaluationSchema = z
  .object({
    findings: z.array(AiFindingSchema).max(20),
    // An explicit statement that the model lacked enough context — surfaced to
    // the UI as INSUFFICIENT_EVIDENCE rather than a fabricated verdict.
    insufficientEvidence: z.boolean(),
    summary: z.string().max(2000),
  })
  .strict();

export type AiEvaluation = z.infer<typeof AiEvaluationSchema>;
export type AiFinding = z.infer<typeof AiFindingSchema>;

/**
 * Tolerant JSON extraction: models sometimes wrap JSON in prose or code fences.
 * We extract the first balanced JSON object. If none is found we return null.
 */
export function extractJson(text: string): unknown | null {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  // Fast path.
  try {
    return JSON.parse(candidate);
  } catch {
    // Slow path: find the first { ... } balanced region.
    const start = candidate.indexOf("{");
    if (start === -1) return null;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(candidate.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }
}
