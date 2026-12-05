/**
 * API client.
 *
 * Thin wrapper around fetch that always hits the real backend. Errors are
 * normalised so every page can render a consistent error state. No mock data is
 * used anywhere in the app.
 */

const BASE = import.meta.env.VITE_API_BASE ?? "";

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

async function request(path, init) {
  let res;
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
    const message = json?.error?.message ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, message, json?.error?.details);
  }
  return json;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export const api = {
  dashboard: () => request("/api/v1/monitoring/dashboard"),
  analytics: () => request("/api/v1/monitoring/analytics"),
  queue: () => request("/api/v1/monitoring/queue"),
  deadLetters: () => request("/api/v1/monitoring/dead-letters"),
  replayDeadLetter: (id) => request(`/api/v1/monitoring/dead-letters/${encodeURIComponent(id)}/replay`, { method: "POST" }),
  calls: (params) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request(`/api/v1/calls?${qs.toString()}`);
  },
  call: (callId) => request(`/api/v1/calls/${encodeURIComponent(callId)}`),
  policies: () => request("/api/v1/policies"),
  policyAudit: (key) => request(`/api/v1/policies/audit${key ? `?policyKey=${key}` : ""}`),
  enablePolicy: (key) => request(`/api/v1/policies/${key}/enable`, { method: "POST", body: JSON.stringify({ actor: "dashboard" }) }),
  disablePolicy: (key) => request(`/api/v1/policies/${key}/disable`, { method: "POST", body: JSON.stringify({ actor: "dashboard" }) }),
  setSeverity: (key, severity) =>
    request(`/api/v1/policies/${key}/severity`, { method: "PATCH", body: JSON.stringify({ severity, actor: "dashboard" }) }),
  incidents: (params) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request(`/api/v1/incidents?${qs.toString()}`);
  },
  updateIncident: (id, body) =>
    request(`/api/v1/incidents/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
};
