/**
 * Typed API client.
 *
 * Thin wrapper around fetch that always hits the real backend. Errors are
 * normalised so every page can render a consistent error state. No mock data is
 * used anywhere in the app.
 */

const BASE = import.meta.env.VITE_API_BASE ?? "";

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch (e) {
    throw new ApiError(0, "Network error: could not reach the API server");
  }
  const text = await res.text();
  const json = text ? safeJson(text) : null;
  if (!res.ok) {
    const message = (json as { error?: { message?: string } })?.error?.message ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, message, (json as { error?: { details?: unknown } })?.error?.details);
  }
  return json as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// ---- Types (mirror the backend responses) ----

export interface DashboardStats {
  totalCalls: number;
  callsAwaitingEvaluation: number;
  totalViolations: number;
  criticalIncidents: number;
  openIncidents: number;
  complianceRate: number;
  avgProcessingLatencyMs: number | null;
  avgRiskScore: number | null;
}

export interface CallListItem {
  callId: string;
  conversationId: string;
  agentId: string;
  startedAt: string;
  durationSec: number;
  turnCount: number;
  status: string;
  riskScore: number | null;
  riskBand: string | null;
  reviewStatus: string | null;
  violationCount: number;
  topSeverity: string | null;
}

export interface CallListResponse {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: CallListItem[];
}

export interface FindingDetail {
  id: string;
  policyKey: string;
  policyVersionNo: number;
  category: string;
  severity: string;
  detectionMethod: string;
  confidence: number | null;
  evidence: { summary?: string; turnIndices?: number[] };
  explanation: string;
  outcome: string;
}

export interface CallDetail {
  callId: string;
  agentId: string;
  customerRef: string;
  startedAt: string;
  durationSec: number;
  policyVersion: string;
  status: string;
  turns: Array<{ index: number; speaker: string; text: string; timestamp: string | null; highlight: Array<{ policyKey: string; severity: string; category: string; detectionMethod: string }> }>;
  events: Array<{ type: string; occurredAt: string }>;
  adversarial: Array<{ turnIndex: number; kind: string; detail: string }>;
  runs: Array<{ id: string; riskScore: number | null; riskBand: string | null; mode: string; aiStatus: string | null; policyVersion: string; reviewStatus: string; startedAt: string; durationMs: number | null; findings: FindingDetail[] }>;
}

export interface PolicyVersion {
  id: string;
  version: number;
  severity: string;
  enabled: boolean;
  explanation: string;
  authoredBy: string;
  changeNote: string | null;
  createdAt: string;
}

export interface Policy {
  id: string;
  key: string;
  title: string;
  description: string;
  category: string;
  versions: PolicyVersion[];
}

export interface Incident {
  id: string;
  findingId: string;
  callId: string;
  severity: string;
  category: string;
  status: string;
  reviewerNotes: string | null;
  reviewedBy: string | null;
  createdAt: string;
}

export interface QueueHealth {
  redisReachable: boolean;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: number;
  deadLetterCount: number;
  deadLetterUnreplayed: number;
  workers: number;
}

export interface Analytics {
  trend: Array<{ day: string; CRITICAL: number; HIGH: number; MEDIUM: number; LOW: number; INFORMATIONAL: number }>;
  severity: Record<string, number>;
  category: Array<{ category: string; count: number }>;
  agents: Array<{ agentId: string; avgRisk: number; findings: number }>;
  unresolvedCritical: Incident[];
}

export const api = {
  dashboard: () => request<DashboardStats>("/api/v1/monitoring/dashboard"),
  analytics: () => request<Analytics>("/api/v1/monitoring/analytics"),
  queue: () => request<QueueHealth>("/api/v1/monitoring/queue"),
  deadLetters: () => request<{ items: unknown[] }>("/api/v1/monitoring/dead-letters"),
  calls: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<CallListResponse>(`/api/v1/calls?${qs.toString()}`);
  },
  call: (callId: string) => request<CallDetail>(`/api/v1/calls/${encodeURIComponent(callId)}`),
  policies: () => request<{ items: Policy[] }>("/api/v1/policies"),
  policyAudit: (key?: string) => request<{ items: unknown[] }>(`/api/v1/policies/audit${key ? `?policyKey=${key}` : ""}`),
  enablePolicy: (key: string) => request(`/api/v1/policies/${key}/enable`, { method: "POST", body: JSON.stringify({ actor: "dashboard" }) }),
  disablePolicy: (key: string) => request(`/api/v1/policies/${key}/disable`, { method: "POST", body: JSON.stringify({ actor: "dashboard" }) }),
  setSeverity: (key: string, severity: string) =>
    request(`/api/v1/policies/${key}/severity`, { method: "PATCH", body: JSON.stringify({ severity, actor: "dashboard" }) }),
  incidents: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<{ page: number; pageSize: number; total: number; totalPages: number; items: Incident[] }>(`/api/v1/incidents?${qs.toString()}`);
  },
  updateIncident: (id: string, body: { status?: string; reviewerNotes?: string; reviewedBy?: string }) =>
    request<Incident>(`/api/v1/incidents/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
};
