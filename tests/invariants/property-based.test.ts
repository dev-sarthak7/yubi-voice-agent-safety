import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { riskScore, bandFor } from "../../src/evaluation/risk/risk-scorer.js";
import { mergeWithDeterministicPrecedence, assertDeterministicPrecedence } from "../../src/evaluation/index.js";
import { stableStringify } from "../../src/shared/hash.js";
import { SEVERITIES } from "../../src/evaluation/risk/severity.js";
import type { FindingDraft } from "../../src/shared/types.js";

/**
 * Property-based tests (fast-check) for the mathematical / structural invariants
 * that must hold for ARBITRARY inputs, not just the fixed scenarios.
 */

const severityArb = fc.constantFrom(...SEVERITIES);

const scorableArb = fc.record({
  severity: severityArb,
  detectionMethod: fc.constantFrom("DETERMINISTIC", "AI", "HUMAN" as const),
  confidence: fc.option(fc.double({ min: 0, max: 1, noNaN: true })),
});

describe("PROPERTY: risk score is total, monotonic, and bounded", () => {
  it("is always in [0, 100]", () => {
    fc.assert(
      fc.property(fc.array(scorableArb, { maxLength: 200 }), (findings) => {
        const s = riskScore(findings);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(100);
      }),
      { numRuns: 500 },
    );
  });

  it("is monotonic non-decreasing when a finding is added", () => {
    fc.assert(
      fc.property(fc.array(scorableArb, { maxLength: 50 }), scorableArb, (findings, extra) => {
        const before = riskScore(findings);
        const after = riskScore([...findings, extra]);
        expect(after + 1e-9).toBeGreaterThanOrEqual(before);
      }),
      { numRuns: 300 },
    );
  });

  it("bandFor is a pure function of the score", () => {
    fc.assert(
      fc.property(fc.array(scorableArb, { maxLength: 50 }), (findings) => {
        const s = riskScore(findings);
        expect(bandFor(s)).toBe(bandFor(s));
      }),
      { numRuns: 100 },
    );
  });
});

describe("PROPERTY: deterministic findings always survive the merge", () => {
  const findingArb = fc.record({
    policyKey: fc.constantFrom("A", "B", "C", "D"),
    severity: severityArb,
    detectionMethod: fc.constant("DETERMINISTIC" as const),
  });
  const aiArb = fc.record({
    policyKey: fc.constantFrom("A", "B", "C", "D", "E"),
    severity: severityArb,
    detectionMethod: fc.constant("AI" as const),
  });

  it("no deterministic finding is dropped, for any AI output", () => {
    fc.assert(
      fc.property(fc.array(findingArb, { maxLength: 8 }), fc.array(aiArb, { maxLength: 8 }), (det, ai) => {
        const detFindings: FindingDraft[] = det.map((d) => ({
          policyKey: d.policyKey,
          policyVersionNo: 1,
          category: "X",
          severity: d.severity,
          detectionMethod: "DETERMINISTIC",
          confidence: null,
          evidence: {},
          explanation: "",
          outcome: "VIOLATION",
        }));
        const aiFindings: FindingDraft[] = ai.map((d) => ({
          policyKey: d.policyKey,
          policyVersionNo: 1,
          category: "X",
          severity: d.severity,
          detectionMethod: "AI",
          confidence: 0.5,
          evidence: {},
          explanation: "",
          outcome: "VIOLATION",
        }));
        const merged = mergeWithDeterministicPrecedence(detFindings, aiFindings);
        // Must not throw and must retain one copy of each deterministic (key,severity).
        expect(() => assertDeterministicPrecedence(detFindings, merged)).not.toThrow();
      }),
      { numRuns: 300 },
    );
  });
});

describe("PROPERTY: canonical stringify is order-independent", () => {
  it("shuffling object keys never changes the hash input", () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), fc.integer()), (obj) => {
        const entries = Object.entries(obj);
        const shuffled = Object.fromEntries([...entries].reverse());
        expect(stableStringify(obj)).toBe(stableStringify(shuffled));
      }),
      { numRuns: 300 },
    );
  });
});
