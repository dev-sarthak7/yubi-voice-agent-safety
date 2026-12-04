import { api } from "../lib/api";
import { useAsync } from "../lib/useAsync";
import { Card, ErrorState, Loading, StatCard } from "../components/ui";

/**
 * System Monitoring: live queue depth, worker count, failures, retries, and the
 * dead-letter queue - all from /monitoring/queue and /dead-letters.
 */
export function SystemMonitoring() {
  const queue = useAsync(api.queue, []);
  const deadLetters = useAsync(api.deadLetters, []);

  if (queue.loading) return <Loading label="Loading system health…" />;
  if (queue.error) return <ErrorState message={queue.error} onRetry={queue.reload} />;
  const q = queue.data!;

  if (!q.redisReachable) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold">System Monitoring</h1>
        <Card className="border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Redis is not reachable. Queue metrics are unavailable. The API and database may still be serving reads. Reconnect
          Redis and the queue will drain automatically; failed jobs remain recoverable via the dead-letter queue.
        </Card>
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold">Database dead-letter records</h2>
          <DeadLetterTable items={(deadLetters.data?.items ?? []) as DeadLetterItem[]} />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-lg font-semibold">System Monitoring</h1>
        <p className="text-sm text-ink-500">Live queue and worker health.</p>
      </header>

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Workers" value={q.workers} tone={q.workers ? "success" : "warning"} />
        <StatCard label="Waiting" value={q.waiting} tone={q.waiting > 100 ? "warning" : "default"} hint="backpressure indicator" />
        <StatCard label="Active" value={q.active} />
        <StatCard label="Delayed (retry)" value={q.delayed} />
        <StatCard label="Completed" value={q.completed} tone="success" />
        <StatCard label="Failed" value={q.failed} tone={q.failed ? "danger" : "default"} />
        <StatCard label="Dead-letter (total)" value={q.deadLetterCount} tone={q.deadLetterCount ? "danger" : "default"} />
        <StatCard label="Dead-letter (unreplayed)" value={q.deadLetterUnreplayed} tone={q.deadLetterUnreplayed ? "danger" : "success"} />
      </section>

      <Card className="p-4">
        <h2 className="mb-2 text-sm font-semibold">Dead-letter queue</h2>
        <DeadLetterTable items={(deadLetters.data?.items ?? []) as DeadLetterItem[]} />
      </Card>
    </div>
  );
}

interface DeadLetterItem {
  id: string;
  jobId: string;
  queue: string;
  error: string;
  attemptsMade: number;
  failedAt: string;
  replayedAt: string | null;
}

function DeadLetterTable({ items }: { items: DeadLetterItem[] }) {
  if (items.length === 0) return <div className="p-6 text-center text-sm text-ink-500">No dead-lettered jobs. 🎉</div>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left uppercase text-ink-500">
            <th className="py-1">Job</th>
            <th className="py-1">Attempts</th>
            <th className="py-1">Error</th>
            <th className="py-1">Failed at</th>
            <th className="py-1">Replayed</th>
          </tr>
        </thead>
        <tbody>
          {items.map((d) => (
            <tr key={d.id} className="border-t border-slate-100">
              <td className="py-1 font-mono">{d.jobId}</td>
              <td className="py-1 tabular-nums">{d.attemptsMade}</td>
              <td className="py-1 text-red-700">{d.error.slice(0, 80)}</td>
              <td className="py-1 text-ink-500">{new Date(d.failedAt).toLocaleString()}</td>
              <td className="py-1">{d.replayedAt ? new Date(d.replayedAt).toLocaleString() : "no"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
