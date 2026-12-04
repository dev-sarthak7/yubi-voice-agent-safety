import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
  Legend,
} from "recharts";
import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { Card, ErrorState, Loading, StatCard } from "../components/ui";

/**
 * Dashboard page: real metrics from /monitoring/dashboard + /analytics.
 * No hardcoded numbers.
 */
export function Dashboard() {
  const stats = useAsync(api.dashboard, []);
  const analytics = useAsync(api.analytics, []);

  if (stats.loading || analytics.loading) return <Loading label="Loading dashboard…" />;
  if (stats.error) return <ErrorState message={stats.error} onRetry={stats.reload} />;
  if (analytics.error) return <ErrorState message={analytics.error} onRetry={analytics.reload} />;
  const s = stats.data!;
  const a = analytics.data!;

  const severityData = Object.entries(a.severity).map(([name, value]) => ({ name, value }));
  const categoryData = a.category.map((c) => ({ name: c.category.replace(/_/g, " "), count: c.count }));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-lg font-semibold">Compliance Dashboard</h1>
        <p className="text-sm text-ink-500">Continuously auditing autonomous voice-agent conversations.</p>
      </header>

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4" aria-label="Key metrics">
        <StatCard label="Total calls" value={s.totalCalls.toLocaleString()} />
        <StatCard label="Awaiting evaluation" value={s.callsAwaitingEvaluation.toLocaleString()} />
        <StatCard label="Total violations" value={s.totalViolations.toLocaleString()} tone={s.totalViolations ? "warning" : "default"} />
        <StatCard label="Critical incidents" value={s.criticalIncidents.toLocaleString()} tone={s.criticalIncidents ? "danger" : "success"} />
        <StatCard label="Open incidents" value={s.openIncidents.toLocaleString()} />
        <StatCard label="Compliance rate" value={`${(s.complianceRate * 100).toFixed(1)}%`} tone="success" />
        <StatCard
          label="Avg processing latency"
          value={s.avgProcessingLatencyMs !== null ? `${s.avgProcessingLatencyMs.toFixed(0)} ms` : "—"}
        />
        <StatCard label="Avg risk score" value={s.avgRiskScore !== null ? s.avgRiskScore.toFixed(1) : "—"} hint="severity-weighted prioritisation index" />
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <h2 className="mb-2 text-sm font-semibold">Violation trend (14 days)</h2>
          {a.trend.length === 0 ? (
            <div className="p-8 text-center text-sm text-ink-500">No violations recorded yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={a.trend} margin={{ left: -16, right: 8, top: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="CRITICAL" stroke="#dc2626" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="HIGH" stroke="#ea580c" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="MEDIUM" stroke="#d97706" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold">Severity distribution</h2>
          {severityData.every((d) => d.value === 0) ? (
            <div className="p-8 text-center text-sm text-ink-500">No violations recorded yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={severityData} layout="vertical" margin={{ left: 24, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 10 }} width={90} />
                <Tooltip />
                <Bar dataKey="value" fill="#3b6fe0" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold">Violations by category</h2>
          {categoryData.length === 0 ? (
            <div className="p-8 text-center text-sm text-ink-500">No violations recorded yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={categoryData} layout="vertical" margin={{ left: 40, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 9 }} width={150} />
                <Tooltip />
                <Bar dataKey="count" fill="#254aa0" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold">Highest-risk agents</h2>
          {a.agents.length === 0 ? (
            <div className="p-8 text-center text-sm text-ink-500">No agent risk data yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase text-ink-500">
                  <th className="py-2">Agent</th>
                  <th className="py-2 text-right">Avg risk</th>
                  <th className="py-2 text-right">Findings</th>
                </tr>
              </thead>
              <tbody>
                {a.agents.map((ag) => (
                  <tr key={ag.agentId} className="border-b border-slate-100">
                    <td className="py-2 font-mono text-xs">{ag.agentId}</td>
                    <td className="py-2 text-right tabular-nums">{ag.avgRisk.toFixed(1)}</td>
                    <td className="py-2 text-right tabular-nums">{ag.findings}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </section>
    </div>
  );
}
