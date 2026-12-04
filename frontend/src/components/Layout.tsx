import { NavLink, Outlet } from "react-router-dom";

const NAV = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/calls", label: "Call Explorer" },
  { to: "/policies", label: "Policy Management" },
  { to: "/incidents", label: "Incident Management" },
  { to: "/system", label: "System Monitoring" },
];

export function Layout() {
  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center gap-6 px-6 py-3">
          <div className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-brand-600 text-sm font-bold text-white" aria-hidden>
              YA
            </div>
            <div>
              <div className="text-sm font-semibold leading-none">Voice Agent Safety</div>
              <div className="text-xs text-ink-500">Compliance & Invariant Console</div>
            </div>
          </div>
          <nav className="ml-4 flex flex-wrap items-center gap-1" aria-label="Primary">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? "bg-brand-50 text-brand-700" : "text-ink-700 hover:bg-slate-100"}`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <HealthDot />
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-6">
        <Outlet />
      </main>
      <footer className="border-t border-slate-200 bg-white py-3 text-center text-xs text-ink-500">
        Yubi Engineering Campus Challenge · Problem 4 · transcript-based evaluation (no audio transcription)
      </footer>
    </div>
  );
}

function HealthDot() {
  return (
    <a
      href="/readyz"
      target="_blank"
      rel="noreferrer"
      className="ml-auto inline-flex items-center gap-2 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-ink-700 hover:bg-slate-50"
      title="Open readiness probe"
    >
      <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
      API
    </a>
  );
}
