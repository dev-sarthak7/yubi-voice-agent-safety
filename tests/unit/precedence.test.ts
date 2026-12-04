import { describe, it, expect } from "vitest";
import { mergeWithDeterministicPrecedence, assertDeterministicPrecedence } from "../../src/evaluation/index.js";
import type { FindingDraft } from "../../src/shared/types.js";

function finding(policyKey: string, severity: FindingDraft["severity"], method: FindingDraft["detectionMethod"], confidence: number | null = null): FindingDraft {
  return {
    policyKey,
    policyVersionNo: 1,
    category: "X",
    severity,
    detectionMethod: method,
    confidence,
    evidence: {},
    explanation: "e",
    outcome: "VIOLATION",
  };
}

/**
 * Invariant #3: a critical deterministic finding can NEVER be removed or
 * downgraded by the AI layer. This is the single most important safety
 * property of the merge.
 */
describe("deterministic precedence merge", () => {
  it("keeps every deterministic finding verbatim", () => {
    const det = [finding("A", "CRITICAL", "DETERMINISTIC")];
    const ai = [finding("A", "LOW", "AI", 0.9), finding("B", "HIGH", "AI", 0.9)];
    const merged = mergeWithDeterministicPrecedence(det, ai);
    const a = merged.filter((f) => f.policyKey === "A");
    expect(a).toHaveLength(1);
    expect(a[0].severity).toBe("CRITICAL");
    expect(a[0].detectionMethod).toBe("DETERMINISTIC");
  });

  it("adds AI findings only on policies the deterministic engine did NOT flag", () => {
    const merged = mergeWithDeterministicPrecedence([finding("A", "HIGH", "DETERMINISTIC")], [finding("B", "MEDIUM", "AI", 0.5)]);
    expect(merged.map((f) => f.policyKey).sort()).toEqual(["A", "B"]);
  });

  it("never lets the AI DELETE a deterministic finding (empty AI output)", () => {
    const det = [finding("A", "CRITICAL", "DETERMINISTIC"), finding("B", "HIGH", "DETERMINISTIC")];
    const merged = mergeWithDeterministicPrecedence(det, []);
    expect(merged).toHaveLength(2);
  });

  it("assertDeterministicPrecedence throws if a deterministic finding is dropped", () => {
    const det = [finding("A", "CRITICAL", "DETERMINISTIC")];
    expect(() => assertDeterministicPrecedence(det, [])).toThrow(/INVARIANT #3/);
  });

  it("assertDeterministicPrecedence passes when findings survive", () => {
    const det = [finding("A", "CRITICAL", "DETERMINISTIC")];
    expect(() => assertDeterministicPrecedence(det, mergeWithDeterministicPrecedence(det, []))).not.toThrow();
  });
});
