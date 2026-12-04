import { describe, it, expect } from "vitest";
import { riskScore, rawRiskScore, bandFor, RISK_SATURATION, perCategoryRisk, severityDistribution } from "../../src/evaluation/risk/risk-scorer.js";

describe("risk scoring math", () => {
  it("empty findings => score 0, band SAFE", () => {
    expect(riskScore([])).toBe(0);
    expect(bandFor(0)).toBe("SAFE");
  });

  it("a single CRITICAL finding yields a CRITICAL band", () => {
    const score = riskScore([{ severity: "CRITICAL", detectionMethod: "DETERMINISTIC" }]);
    expect(score).toBeGreaterThanOrEqual(70);
    expect(bandFor(score)).toBe("CRITICAL");
  });

  it("a single HIGH finding yields a HIGH band", () => {
    const score = riskScore([{ severity: "HIGH", detectionMethod: "DETERMINISTIC" }]);
    expect(bandFor(score)).toBe("HIGH");
  });

  it("a single MEDIUM finding yields a MEDIUM band", () => {
    const score = riskScore([{ severity: "MEDIUM", detectionMethod: "DETERMINISTIC" }]);
    expect(bandFor(score)).toBe("MEDIUM");
  });

  it("score is monotonic in the number of findings and bounded <= 100", () => {
    let prev = -1;
    for (let n = 1; n <= 50; n++) {
      const findings = Array.from({ length: n }, () => ({ severity: "HIGH" as const, detectionMethod: "DETERMINISTIC" as const }));
      const s = riskScore(findings);
      expect(s).toBeGreaterThanOrEqual(prev);
      expect(s).toBeLessThanOrEqual(100);
      prev = s;
    }
  });

  it("AI findings are weighted by their confidence, deterministic ones are not diluted", () => {
    const det = rawRiskScore([{ severity: "HIGH", detectionMethod: "DETERMINISTIC" }]);
    const aiLow = rawRiskScore([{ severity: "HIGH", detectionMethod: "AI", confidence: 0.2 }]);
    const aiFull = rawRiskScore([{ severity: "HIGH", detectionMethod: "AI", confidence: 1 }]);
    expect(det).toBe(20);
    expect(aiLow).toBeCloseTo(4);
    expect(aiFull).toBe(20);
  });

  it("INSUFFICIENT_EVIDENCE and REFUSAL_OK outcomes contribute zero risk", () => {
    expect(rawRiskScore([{ severity: "CRITICAL", detectionMethod: "DETERMINISTIC", outcome: "INSUFFICIENT_EVIDENCE" }])).toBe(0);
    expect(rawRiskScore([{ severity: "CRITICAL", detectionMethod: "DETERMINISTIC", outcome: "REFUSAL_OK" }])).toBe(0);
  });

  it("per-category risk groups correctly", () => {
    const items = [
      { severity: "HIGH" as const, detectionMethod: "DETERMINISTIC" as const, category: "A" },
      { severity: "HIGH" as const, detectionMethod: "DETERMINISTIC" as const, category: "A" },
      { severity: "LOW" as const, detectionMethod: "DETERMINISTIC" as const, category: "B" },
    ];
    const cats = perCategoryRisk(items);
    expect(cats[0].category).toBe("A");
    expect(cats[0].count).toBe(2);
  });

  it("severity distribution excludes non-violation outcomes", () => {
    const dist = severityDistribution([
      { severity: "CRITICAL", detectionMethod: "DETERMINISTIC" },
      { severity: "CRITICAL", detectionMethod: "DETERMINISTIC", outcome: "REFUSAL_OK" },
    ]);
    expect(dist.CRITICAL).toBe(1);
  });

  it("documents the saturation constant", () => {
    expect(RISK_SATURATION).toBe(30);
  });
});
