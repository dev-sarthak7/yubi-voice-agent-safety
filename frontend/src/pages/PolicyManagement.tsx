import { useState } from "react";
import { api, type Policy } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { Card, EmptyState, ErrorState, Loading, SeverityBadge, StatusPill } from "../components/ui";

const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"];

/**
 * Policy Management: list policies, toggle enabled, change severity, inspect
 * version history and the change audit trail. Every mutation creates a new
 * policy version (history is never overwritten).
 */
export function PolicyManagement() {
  const policies = useAsync(api.policies, []);
  const audit = useAsync(() => api.policyAudit(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try {
      await fn();
      policies.reload();
      audit.reload();
    } finally {
      setBusy(null);
    }
  }

  if (policies.loading) return <Loading label="Loading policies…" />;
  if (policies.error) return <ErrorState message={policies.error} onRetry={policies.reload} />;

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-lg font-semibold">Policy Management</h1>
        <p className="text-sm text-ink-500">Enable, disable, and re-severity policies. Changes are versioned and audited.</p>
      </header>

      {policies.data?.items.length === 0 ? (
        <Card>
          <EmptyState title="No policies defined" hint="Run the seed script to load the default catalog." />
        </Card>
      ) : (
        <div className="space-y-3">
          {policies.data?.items.map((p) => {
            const latest = p.versions[0];
            return (
              <Card key={p.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{p.key}</span>
                      <SeverityBadge severity={latest?.severity ?? null} />
                      <StatusPill status={latest?.enabled ? "COMPLETED" : "FAILED"} />
                      <span className="text-xs text-ink-500">v{latest?.version}</span>
                    </div>
                    <div className="mt-1 text-sm font-medium">{p.title}</div>
                    <p className="mt-0.5 max-w-3xl text-xs text-ink-500">{p.description}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 text-xs">
                      Severity
                      <select
                        className="rounded-md border border-slate-300 px-2 py-1 text-xs"
                        value={latest?.severity}
                        disabled={busy === p.key}
                        onChange={(e) => act(p.key, () => api.setSeverity(p.key, e.target.value))}
                      >
                        {SEVERITIES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="rounded-md border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-40"
                      disabled={busy === p.key}
                      onClick={() => act(p.key, () => (latest?.enabled ? api.disablePolicy(p.key) : api.enablePolicy(p.key)))}
                    >
                      {latest?.enabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      className="rounded-md border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50"
                      onClick={() => setExpanded(expanded === p.key ? null : p.key)}
                    >
                      {expanded === p.key ? "Hide" : "Version"} history
                    </button>
                  </div>
                </div>
                {expanded === p.key && (
                  <div className="mt-3 overflow-x-auto border-t border-slate-200 pt-3">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left uppercase text-ink-500">
                          <th className="py-1">Version</th>
                          <th className="py-1">Severity</th>
                          <th className="py-1">Enabled</th>
                          <th className="py-1">Author</th>
                          <th className="py-1">Note</th>
                          <th className="py-1">Created</th>
                        </tr>
                      </thead>
                      <tbody>
                        {p.versions.map((v) => (
                          <tr key={v.id} className="border-t border-slate-100">
                            <td className="py-1 tabular-nums">v{v.version}</td>
                            <td className="py-1">{v.severity}</td>
                            <td className="py-1">{v.enabled ? "yes" : "no"}</td>
                            <td className="py-1">{v.authoredBy}</td>
                            <td className="py-1 text-ink-500">{v.changeNote ?? "—"}</td>
                            <td className="py-1 text-ink-500">{new Date(v.createdAt).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Card className="p-4">
        <h2 className="mb-2 text-sm font-semibold">Policy change audit trail</h2>
        <AuditTable items={(audit.data?.items ?? []) as AuditItem[]} />
      </Card>
    </div>
  );
}

interface AuditItem {
  id: string;
  policyKey: string;
  version: number;
  action: string;
  actor: string;
  createdAt: string;
}

function AuditTable({ items }: { items: AuditItem[] }) {
  if (items.length === 0) return <div className="p-6 text-center text-sm text-ink-500">No policy changes recorded yet.</div>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left uppercase text-ink-500">
            <th className="py-1">Policy</th>
            <th className="py-1">Action</th>
            <th className="py-1">Version</th>
            <th className="py-1">Actor</th>
            <th className="py-1">When</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.id} className="border-t border-slate-100">
              <td className="py-1 font-mono">{it.policyKey}</td>
              <td className="py-1">{it.action}</td>
              <td className="py-1 tabular-nums">v{it.version}</td>
              <td className="py-1">{it.actor}</td>
              <td className="py-1 text-ink-500">{new Date(it.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
