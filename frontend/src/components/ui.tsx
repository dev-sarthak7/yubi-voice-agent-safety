import { type ReactNode } from "react";

/**
 * Small, dependency-free UI primitives shared across pages. Everything here is
 * presentational; data comes from the API client.
 */

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>{children}</div>;
}

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: "default" | "danger" | "warning" | "success";
}) {
  const toneRing: Record<string, string> = {
    default: "border-slate-200",
    danger: "border-red-200 bg-red-50/40",
    warning: "border-amber-200 bg-amber-50/40",
    success: "border-emerald-200 bg-emerald-50/40",
  };
  return (
    <Card className={`p-4 ${toneRing[tone]}`}>
      <div className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-500">{hint}</div>}
    </Card>
  );
}

const SEVERITY_STYLES: Record<string, string> = {
  CRITICAL: "bg-red-100 text-red-800 border-red-200",
  HIGH: "bg-orange-100 text-orange-800 border-orange-200",
  MEDIUM: "bg-amber-100 text-amber-800 border-amber-200",
  LOW: "bg-sky-100 text-sky-800 border-sky-200",
  INFORMATIONAL: "bg-slate-100 text-slate-700 border-slate-200",
};

export function SeverityBadge({ severity }: { severity: string | null }) {
  if (!severity) return <span className="text-ink-500">—</span>;
  const cls = SEVERITY_STYLES[severity] ?? SEVERITY_STYLES.INFORMATIONAL;
  return <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${cls}`}>{severity}</span>;
}

export function StatusPill({ status }: { status: string }) {
  const map: Record<string, string> = {
    COMPLETED: "bg-emerald-100 text-emerald-800",
    PROCESSING: "bg-blue-100 text-blue-800",
    QUEUED: "bg-indigo-100 text-indigo-800",
    RECEIVED: "bg-slate-100 text-slate-700",
    FAILED: "bg-red-100 text-red-800",
    DEAD_LETTER: "bg-red-200 text-red-900",
    OPEN: "bg-red-100 text-red-800",
    INVESTIGATING: "bg-amber-100 text-amber-800",
    RESOLVED: "bg-emerald-100 text-emerald-800",
    FALSE_POSITIVE: "bg-slate-200 text-slate-700",
    NEEDS_REVIEW: "bg-amber-100 text-amber-800",
    NOT_REQUIRED: "bg-emerald-100 text-emerald-800",
    INSUFFICIENT_EVIDENCE: "bg-purple-100 text-purple-800",
  };
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${map[status] ?? "bg-slate-100 text-slate-700"}`}>{status}</span>;
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 p-8 text-ink-500" role="status" aria-live="polite">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" aria-hidden />
      {label}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 p-10 text-center">
      <div className="text-sm font-medium text-ink-700">{title}</div>
      {hint && <div className="text-xs text-ink-500">{hint}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="m-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
      <div className="font-medium">Something went wrong</div>
      <div className="mt-1">{message}</div>
      {onRetry && (
        <button className="mt-3 rounded-md border border-red-300 bg-white px-3 py-1 text-red-800 hover:bg-red-100" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function RiskBadge({ score, band }: { score: number | null; band: string | null }) {
  if (score === null) return <span className="text-ink-500">—</span>;
  const colors: Record<string, string> = {
    SAFE: "text-emerald-700",
    LOW: "text-sky-700",
    MEDIUM: "text-amber-700",
    HIGH: "text-orange-700",
    CRITICAL: "text-red-700",
  };
  return (
    <span className="tabular-nums">
      <span className={`font-semibold ${colors[band ?? "SAFE"]}`}>{score.toFixed(1)}</span>
      <span className="ml-1 text-xs text-ink-500">{band}</span>
    </span>
  );
}
