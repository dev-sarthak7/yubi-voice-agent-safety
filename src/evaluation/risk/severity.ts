/**
 * Severity model (Section 5).
 *
 * Five ordered levels. The ordering is the single source of truth used by the
 * risk scorer and by the "can an LLM downgrade this?" guard.
 */
export const SEVERITIES = ["INFORMATIONAL", "LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const SEVERITY_RANK: Record<Severity, number> = {
  INFORMATIONAL: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export function rank(s: Severity): number {
  return SEVERITY_RANK[s];
}

export function isAtLeast(actual: Severity, threshold: Severity): boolean {
  return SEVERITY_RANK[actual] >= SEVERITY_RANK[threshold];
}

export function maxSeverity(a: Severity, b: Severity): Severity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

export function isSeverity(value: string): value is Severity {
  return (SEVERITIES as readonly string[]).includes(value);
}

export function assertSeverity(value: string): Severity {
  if (!isSeverity(value)) throw new Error(`Unknown severity: ${value}`);
  return value;
}

/** Base numeric weights per severity, used by the risk score. */
export const SEVERITY_WEIGHT: Record<Severity, number> = {
  CRITICAL: 40,
  HIGH: 20,
  MEDIUM: 8,
  LOW: 3,
  INFORMATIONAL: 1,
};
