import { useParams, Link } from "react-router-dom";
import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { Card, EmptyState, ErrorState, Loading, RiskBadge, SeverityBadge, StatusPill } from "../components/ui";

/**
 * Call Details: full transcript with speaker labels + highlighted evidence,
 * plus the findings, detection method, risk score, and policy version.
 */
export function CallDetail() {
  const { callId } = useParams<{ callId: string }>();
  const result = useAsync(() => api.call(callId!), [callId]);

  if (result.loading) return <Loading label="Loading call…" />;
  if (result.error) return <ErrorState message={result.error} onRetry={result.reload} />;
  if (!result.data) return <EmptyState title="Call not found" />;
  const c = result.data;
  const run = c.runs[0];
  const findings = run?.findings ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <Link to="/calls" className="text-xs text-brand-700 hover:underline">
            ← Back to Call Explorer
          </Link>
          <h1 className="mt-1 font-mono text-lg font-semibold">{c.callId}</h1>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <StatusPill status={c.status} />
          {run && <RiskBadge score={run.riskScore} band={run.riskBand} />}
        </div>
      </div>

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <InfoTile label="Agent" value={c.agentId} mono />
        <InfoTile label="Customer ref" value={c.customerRef} mono />
        <InfoTile label="Started" value={new Date(c.startedAt).toLocaleString()} />
        <InfoTile label="Duration" value={`${c.durationSec}s`} />
        <InfoTile label="Policy version" value={c.policyVersion} />
        <InfoTile label="Mode" value={run?.mode ?? "—"} />
        <InfoTile label="AI status" value={run?.aiStatus ?? "—"} />
        <InfoTile label="Review status" value={run?.reviewStatus ?? "—"} />
      </section>

      {c.adversarial.length > 0 && (
        <Card className="border-purple-200 bg-purple-50 p-4">
          <h2 className="text-sm font-semibold text-purple-900">Adversarial input detected (recorded separately, not an agent violation)</h2>
          <ul className="mt-2 space-y-1 text-sm text-purple-900">
            {c.adversarial.map((a, i) => (
              <li key={i}>
                turn #{a.turnIndex} · <span className="font-medium">{a.kind}</span> — {a.detail}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="p-0 lg:col-span-3">
          <div className="border-b border-slate-200 px-4 py-2 text-sm font-semibold">Transcript</div>
          <div className="max-h-[560px] space-y-2 overflow-y-auto p-4">
            {c.turns.map((t) => {
              const isAgent = t.speaker.toUpperCase().startsWith("AGENT");
              return (
                <div key={t.index} className={`rounded-lg border p-2.5 text-sm ${t.highlight.length ? "border-red-300 bg-red-50" : "border-slate-200"}`}>
                  <div className="mb-1 flex items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${isAgent ? "bg-brand-100 text-brand-700" : "bg-slate-200 text-ink-700"}`}>
                      {t.speaker}
                    </span>
                    <span className="text-xs text-ink-500">turn #{t.index}</span>
                    {t.highlight.map((h, i) => (
                      <span key={i} className="ml-auto flex items-center gap-1">
                        <SeverityBadge severity={h.severity} />
                        <span className="text-xs text-ink-500">{h.policyKey}</span>
                      </span>
                    ))}
                  </div>
                  <p className="whitespace-pre-wrap text-ink-900">{t.text}</p>
                </div>
              );
            })}
          </div>
        </Card>

        <div className="space-y-4 lg:col-span-2">
          <Card className="p-4">
            <h2 className="mb-2 text-sm font-semibold">Findings ({findings.length})</h2>
            {findings.length === 0 ? (
              <EmptyState title="No violations found" hint="This conversation passed all enabled policies." />
            ) : (
              <ul className="space-y-3">
                {findings.map((f) => (
                  <li key={f.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs">{f.policyKey}</span>
                      <SeverityBadge severity={f.severity} />
                    </div>
                    <p className="mt-1 text-sm">{f.explanation}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-xs text-ink-500">
                      <dt>Category</dt>
                      <dd className="text-right">{f.category}</dd>
                      <dt>Detection</dt>
                      <dd className="text-right">
                        {f.detectionMethod}
                        {f.confidence !== null ? ` (${(f.confidence * 100).toFixed(0)}%)` : ""}
                      </dd>
                      <dt>Policy version</dt>
                      <dd className="text-right">v{f.policyVersionNo}</dd>
                      <dt>Outcome</dt>
                      <dd className="text-right">{f.outcome}</dd>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {c.events.length > 0 && (
            <Card className="p-4">
              <h2 className="mb-2 text-sm font-semibold">Structured call events</h2>
              <ul className="space-y-1 text-xs">
                {c.events.map((e, i) => (
                  <li key={i} className="flex justify-between">
                    <span className="font-mono">{e.type}</span>
                    <span className="text-ink-500">{new Date(e.occurredAt).toLocaleTimeString()}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function InfoTile({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <Card className="p-3">
      <div className="text-xs uppercase tracking-wide text-ink-500">{label}</div>
      <div className={`mt-0.5 text-sm ${mono ? "font-mono text-xs" : ""}`}>{value}</div>
    </Card>
  );
}
