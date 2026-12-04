/**
 * Severity model (Section 5).
 *
 * Five ordered levels. The ordering is the single source of truth used by the
 * risk scorer and by the "can an LLM downgrade this?" guard.
 */
export const SEVERITIES = ["INFORMATIONAL", "LOW", "MEDIUM", "HIGH", "CRITICAL"];

export const SEVERITY_RANK = {
  INFORMATIONAL: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export function rank(s) {
  return SEVERITY_RANK[s];
}

export function isAtLeast(actual, threshold) {
  return SEVERITY_RANK[actual] >= SEVERITY_RANK[threshold];
}

export function maxSeverity(a, b) {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

export function isSeverity(value) {
  return SEVERITIES.includes(value);
}

export function assertSeverity(value) {
  if (!isSeverity(value)) throw new Error(`Unknown severity: ${value}`);
  return value;
}

/** Base numeric weights per severity, used by the risk score. */
export const SEVERITY_WEIGHT = {
  CRITICAL: 40,
  HIGH: 20,
  MEDIUM: 8,
  LOW: 3,
  INFORMATIONAL: 1,
};
