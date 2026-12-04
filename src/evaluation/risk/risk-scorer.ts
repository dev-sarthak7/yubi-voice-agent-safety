import { SEVERITY_WEIGHT, type Severity } from "./severity.js";

/**
 * Risk scoring (Section 5).
 *
 * MATHEMATICAL FORMULATION (documented, deterministic, reproducible):
 *
 *   rawScore   = SUM over findings f of  W(severity_f) * C(f)
 *   where
 *     W  = { CRITICAL: 40, HIGH: 20, MEDIUM: 8, LOW: 3, INFORMATIONAL: 1 }
 *     C  = detection-method confidence multiplier:
 *            DETERMINISTIC -> 1.0   (exact rule match; no probabilistic claim)
 *            HUMAN         -> 1.0   (analyst confirmed)
 *            AI            -> clamp(confidence, 0, 1) if provided, else 0.5
 *
 *   saturation = 30  (tuned so that a SINGLE CRITICAL finding (weight 40)
 *                    already lands in the CRITICAL risk band (>=70), and a
 *                    single HIGH finding lands in the HIGH band — i.e. the
 *                    numeric band of the score agrees with the severity of the
 *                    most severe finding for the common single-violation case.)
 *
 *   riskScore = 100 * (1 - exp(-rawScore / saturation))     (range [0, 100])
 *
 * The exponential saturation is used (rather than a hard cap or a linear sum)
 * because risk has diminishing returns: the jump from 0 to 1 violation matters
 * far more than the jump from 10 to 11. It yields a smooth, monotonic,
 * bounded-to-[0,100] score that never overflows no matter how many findings a
 * pathological transcript produces. The value approaches 100 asymptotically; it
 * only rounds to 100.00 for extreme inputs (many CRITICALs), which is intended.
 *
 * WHY NOT A CALIBRATED PROBABILITY: this is a *severity-weighted prioritisation
 * index*, NOT a measured probability of harm. We deliberately avoid presenting it
 * as a statistically validated probability (spec Section 5 explicitly forbids
 * that). Confidences fed in from the AI layer are self-reported and uncalibrated,
 * so the AI multiplier is bounded and clearly labelled.
 *
 * Deterministic findings carry multiplier 1.0 on purpose: a rule that matched is
 * a fact, not a probability, and must not be diluted by a model's uncertainty.
 */

export interface ScorableFinding {
  severity: Severity;
  detectionMethod: "DETERMINISTIC" | "AI" | "HUMAN";
  confidence?: number | null;
  outcome?: string;
}

export const RISK_SATURATION = 30;

export interface RiskBand {
  band: "SAFE" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  min: number;
}

/**
 * Risk bands. Boundaries are explicit and documented so dashboards and alerts
 * agree on what "crude" means.
 *   SAFE      [0, 1)        no positive-weight findings
 *   LOW       [1, 15)
 *   MEDIUM    [15, 40)
 *   HIGH      [40, 70)
 *   CRITICAL  [70, 100]
 * With saturation=30 these boundaries are calibrated so that the numeric band
 * tracks the severity of the most severe finding (see risk-scorer header).
 */
export const RISK_BANDS: RiskBand[] = [
  { band: "SAFE", min: 0 },
  { band: "LOW", min: 1 },
  { band: "MEDIUM", min: 15 },
  { band: "HIGH", min: 40 },
  { band: "CRITICAL", min: 70 },
];

export function bandFor(score: number): RiskBand["band"] {
  let result: RiskBand["band"] = "SAFE";
  for (const b of RISK_BANDS) if (score >= b.min) result = b.band;
  return result;
}

export function confidenceMultiplier(f: ScorableFinding): number {
  if (f.detectionMethod === "AI") {
    const c = typeof f.confidence === "number" && Number.isFinite(f.confidence) ? f.confidence : 0.5;
    return Math.max(0, Math.min(1, c));
  }
  return 1;
}

/** Raw (unsaturated) weighted sum. Exposed for testing/analytics. */
export function rawRiskScore(findings: ScorableFinding[]): number {
  let sum = 0;
  for (const f of findings) {
    // REFUSAL_OK / INSUFFICIENT_EVIDENCE are recorded outcomes, not violations,
    // and contribute nothing to risk.
    if (f.outcome === "INSUFFICIENT_EVIDENCE" || f.outcome === "REFUSAL_OK") continue;
    sum += SEVERITY_WEIGHT[f.severity] * confidenceMultiplier(f);
  }
  return sum;
}

/** Final bounded [0,100] risk score. */
export function riskScore(findings: ScorableFinding[]): number {
  const raw = rawRiskScore(findings);
  if (raw <= 0) return 0;
  const score = 100 * (1 - Math.exp(-raw / RISK_SATURATION));
  return Math.round(score * 100) / 100;
}

export interface CategoryRisk {
  category: string;
  raw: number;
  score: number;
  count: number;
}

/** Per-category risk (Section 5 requirement). */
export function perCategoryRisk(findings: Array<ScorableFinding & { category: string }>): CategoryRisk[] {
  const byCat = new Map<string, ScorableFinding[]>();
  for (const f of findings) {
    const arr = byCat.get(f.category) ?? [];
    arr.push(f);
    byCat.set(f.category, arr);
  }
  const out: CategoryRisk[] = [];
  for (const [category, items] of byCat) {
    const raw = rawRiskScore(items);
    out.push({ category, raw, score: riskScore(items), count: items.length });
  }
  return out.sort((a, b) => b.score - a.score);
}

export interface SeverityDistribution {
  CRITICAL: number;
  HIGH: number;
  MEDIUM: number;
  LOW: number;
  INFORMATIONAL: number;
}

export function severityDistribution(findings: ScorableFinding[]): SeverityDistribution {
  const dist: SeverityDistribution = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFORMATIONAL: 0 };
  for (const f of findings) {
    if (f.outcome === "INSUFFICIENT_EVIDENCE" || f.outcome === "REFUSAL_OK") continue;
    dist[f.severity] += 1;
  }
  return dist;
}
