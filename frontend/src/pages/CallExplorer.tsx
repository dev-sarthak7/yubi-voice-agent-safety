import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { Card, EmptyState, ErrorState, Loading, RiskBadge, SeverityBadge, StatusPill } from "../components/ui";

const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"];

/**
 * Call Explorer: server-side search + filters + pagination against /calls.
 */
export function CallExplorer() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page") ?? "1");
  const [callId, setCallId] = useState(params.get("callId") ?? "");
  const [agentId, setAgentId] = useState(params.get("agentId") ?? "");
  const [severity, setSeverity] = useState(params.get("severity") ?? "");
  const [category, setCategory] = useState(params.get("category") ?? "");
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");

  const result = useAsync(
    () =>
      api.calls({
        page,
        pageSize: 25,
        callId: params.get("callId") ?? undefined,
        agentId: params.get("agentId") ?? undefined,
        severity: params.get("severity") ?? undefined,
        category: params.get("category") ?? undefined,
        from: params.get("from") ?? undefined,
        to: params.get("to") ?? undefined,
      }),
    [params.toString()],
  );

  function apply(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (callId) next.callId = callId;
    if (agentId) next.agentId = agentId;
    if (severity) next.severity = severity;
    if (category) next.category = category;
    if (from) next.from = from;
    if (to) next.to = to;
    next.page = "1";
    setParams(next);
  }

  function goto(p: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(p));
    setParams(next);
  }

  return (
    <div className="space-y-4">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="text-lg font-semibold">Call Explorer</h1>
          <p className="text-sm text-ink-500">Search and filter evaluated conversations.</p>
        </div>
      </header>

      <Card className="p-4">
        <form onSubmit={apply} className="grid grid-cols-2 gap-3 md:grid-cols-6" aria-label="Filters">
          <label className="flex flex-col gap-1 text-xs text-ink-700">
            Call ID
            <input className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={callId} onChange={(e) => setCallId(e.target.value)} placeholder="e.g. e2e-1" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-700">
            Agent ID
            <input className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={agentId} onChange={(e) => setAgentId(e.target.value)} placeholder="agent-007" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-700">
            Severity
            <select className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={severity} onChange={(e) => setSeverity(e.target.value)}>
              <option value="">Any</option>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-700">
            Category
            <input className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="PRIVACY_PII_DISCLOSURE" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-700">
            From
            <input type="date" className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-700">
            To
            <input type="date" className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <div className="col-span-2 flex items-end gap-2 md:col-span-6">
            <button type="submit" className="rounded-md bg-brand-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
              Apply filters
            </button>
            <button
              type="button"
              className="rounded-md border border-slate-300 px-4 py-1.5 text-sm hover:bg-slate-50"
              onClick={() => {
                setCallId("");
                setAgentId("");
                setSeverity("");
                setCategory("");
                setFrom("");
                setTo("");
                setParams({ page: "1" });
              }}
            >
              Reset
            </button>
          </div>
        </form>
      </Card>

      <Card>
        {result.loading ? (
          <Loading label="Loading calls…" />
        ) : result.error ? (
          <ErrorState message={result.error} onRetry={result.reload} />
        ) : result.data && result.data.items.length === 0 ? (
          <EmptyState title="No calls match your filters" hint="Try broadening the date range or clearing filters." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase text-ink-500">
                  <th className="px-4 py-2">Call ID</th>
                  <th className="px-4 py-2">Agent</th>
                  <th className="px-4 py-2">Started</th>
                  <th className="px-4 py-2 text-right">Turns</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2 text-right">Violations</th>
                  <th className="px-4 py-2">Top severity</th>
                  <th className="px-4 py-2">Risk</th>
                </tr>
              </thead>
              <tbody>
                {result.data?.items.map((c) => (
                  <tr key={c.callId} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="px-4 py-2">
                      <Link className="font-mono text-xs text-brand-700 hover:underline" to={`/calls/${encodeURIComponent(c.callId)}`}>
                        {c.callId}
                      </Link>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{c.agentId}</td>
                    <td className="px-4 py-2 text-xs text-ink-500">{new Date(c.startedAt).toLocaleString()}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{c.turnCount}</td>
                    <td className="px-4 py-2">
                      <StatusPill status={c.status} />
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{c.violationCount}</td>
                    <td className="px-4 py-2">
                      <SeverityBadge severity={c.topSeverity} />
                    </td>
                    <td className="px-4 py-2">
                      <RiskBadge score={c.riskScore} band={c.riskBand} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {result.data && result.data.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-ink-500">
            Page {result.data.page} of {result.data.totalPages} · {result.data.total} results
          </span>
          <div className="flex gap-2">
            <button
              className="rounded-md border border-slate-300 px-3 py-1 disabled:opacity-40"
              disabled={page <= 1}
              onClick={() => goto(page - 1)}
            >
              Previous
            </button>
            <button
              className="rounded-md border border-slate-300 px-3 py-1 disabled:opacity-40"
              disabled={page >= result.data.totalPages}
              onClick={() => goto(page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
