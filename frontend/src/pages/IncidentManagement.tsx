import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type Incident } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { Card, EmptyState, ErrorState, Loading, SeverityBadge, StatusPill } from "../components/ui";

/**
 * Incident Management: review OPEN/INVESTIGATING incidents, add reviewer notes,
 * and move them through to RESOLVED / FALSE_POSITIVE. Underlying findings are
 * never mutated.
 */
export function IncidentManagement() {
  const [status, setStatus] = useState("");
  const [severity, setSeverity] = useState("");
  const incidents = useAsync(() => api.incidents({ status: status || undefined, severity: severity || undefined, pageSize: 50 }), [status, severity]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function update(id: string, body: { status?: string; reviewerNotes?: string }) {
    setBusy(id);
    try {
      await api.updateIncident(id, { ...body, reviewedBy: "dashboard-reviewer" });
      incidents.reload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Incident Management</h1>
          <p className="text-sm text-ink-500">High and critical findings are auto-opened as incidents for review.</p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label className="flex items-center gap-1">
            Status
            <select className="rounded-md border border-slate-300 px-2 py-1" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              {["OPEN", "INVESTIGATING", "RESOLVED", "FALSE_POSITIVE"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            Severity
            <select className="rounded-md border border-slate-300 px-2 py-1" value={severity} onChange={(e) => setSeverity(e.target.value)}>
              <option value="">All</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
            </select>
          </label>
        </div>
      </header>

      {incidents.loading ? (
        <Loading label="Loading incidents…" />
      ) : incidents.error ? (
        <ErrorState message={incidents.error} onRetry={incidents.reload} />
      ) : incidents.data && incidents.data.items.length === 0 ? (
        <Card>
          <EmptyState title="No incidents match your filters" hint="Incidents appear here when HIGH/CRITICAL violations are detected." />
        </Card>
      ) : (
        <div className="space-y-3">
          {incidents.data?.items.map((inc: Incident) => (
            <Card key={inc.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <SeverityBadge severity={inc.severity} />
                    <StatusPill status={inc.status} />
                    <Link className="font-mono text-xs text-brand-700 hover:underline" to={`/calls/${encodeURIComponent(inc.callId)}`}>
                      {inc.callId}
                    </Link>
                  </div>
                  <div className="mt-1 text-xs text-ink-500">
                    {inc.category} · opened {new Date(inc.createdAt).toLocaleString()}
                    {inc.reviewedBy ? ` · reviewed by ${inc.reviewedBy}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    className="rounded-md border border-slate-300 px-2 py-1 text-xs"
                    value={inc.status}
                    disabled={busy === inc.id}
                    onChange={(e) => update(inc.id, { status: e.target.value })}
                  >
                    {["OPEN", "INVESTIGATING", "RESOLVED", "FALSE_POSITIVE"].map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="mt-3 flex items-end gap-2">
                <label className="flex flex-1 flex-col gap-1 text-xs text-ink-700">
                  Reviewer notes
                  <textarea
                    className="rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                    rows={2}
                    value={notes[inc.id] ?? inc.reviewerNotes ?? ""}
                    onChange={(e) => setNotes((n) => ({ ...n, [inc.id]: e.target.value }))}
                    placeholder="Investigation notes…"
                  />
                </label>
                <button
                  className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-40"
                  disabled={busy === inc.id}
                  onClick={() => update(inc.id, { reviewerNotes: notes[inc.id] ?? inc.reviewerNotes ?? "" })}
                >
                  Save note
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
