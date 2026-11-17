import { useEffect } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useSupportAttention } from "../lib/useSupportAttention";
import { usePermissions } from "../lib/usePermissions";

const NAV_SECTIONS: { label: string; items: { to: string; label: string; icon: string }[] }[] = [
  {
    label: "Overview",
    items: [{ to: "/", label: "Overview", icon: "📊" }],
  },
  {
    label: "Business",
    items: [
      { to: "/business", label: "Business Overview", icon: "📈" },
      { to: "/business/groups", label: "Group Economics", icon: "🤝" },
      { to: "/business/inputs", label: "Business Inputs", icon: "🧮" },
    ],
  },
  {
    label: "Money",
    items: [
      { to: "/money/transactions", label: "Transactions", icon: "💸" },
      { to: "/money/controls", label: "Money controls", icon: "🧭" },
      { to: "/money/payments-awaiting", label: "Payments awaiting provider", icon: "🕒" },
      { to: "/money/suspense", label: "Suspense", icon: "⏳" },
      { to: "/money/approvals", label: "Approvals", icon: "✅" },
      { to: "/money/settlement", label: "Platform accounts", icon: "🏦" },
      { to: "/reconciliation", label: "Reconciliation & Treasury", icon: "⚖️" },
    ],
  },
  {
    label: "Risk & People",
    items: [
      { to: "/risk/kyc", label: "Risk, Compliance & KYC", icon: "🛡️" },
      { to: "/risk/recovery", label: "Account recovery", icon: "🔑" },
      { to: "/risk/identity", label: "Identity conflicts", icon: "🪪" },
      { to: "/people", label: "People", icon: "🧑" },
    ],
  },
  {
    label: "Groups",
    items: [
      { to: "/groups", label: "Group Health Monitor", icon: "👥" },
      { to: "/migrations", label: "Existing-Group Migrations", icon: "🔄" },
    ],
  },
  {
    label: "Support",
    items: [
      { to: "/support/tickets", label: "Tickets", icon: "🎫" },
      { to: "/support/chargebacks", label: "Chargebacks", icon: "💳" },
    ],
  },
  {
    label: "System",
    items: [
      { to: "/system/health", label: "System Health", icon: "🩺" },
      { to: "/system/provider", label: "Payment Provider", icon: "🔌" },
      { to: "/system/jobs", label: "Scheduled Jobs", icon: "⏱️" },
      { to: "/system/audit", label: "Audit Trail", icon: "📜" },
      { to: "/system/operational-outcomes", label: "Operational Outcomes", icon: "🧾" },
      { to: "/system/maintenance", label: "Maintenance Mode", icon: "🚧" },
    ],
  },
  {
    label: "AI Operational Layer",
    items: [
      { to: "/ai-findings", label: "AI Findings", icon: "🔎" },
    ],
  },
];

export function Layout() {
  const { logout } = useAuth();
  const { me, can } = usePermissions();
  const env = me?.environment;
  const isDeveloperEdition = env?.edition === "developer";
  const showDevTools = !!env?.developerTools && can("dev_tools");
  // New support work shows as a badge on Tickets and a count in the browser tab,
  // so staff notice it from any page (and from another tab).
  const attention = useSupportAttention();
  const awaiting = attention?.awaitingStaff ?? 0;

  // Sign out after 30 minutes without any activity, so an unattended screen does
  // not stay signed in to money-moving tools.
  useEffect(() => {
    const LIMIT_MS = 30 * 60 * 1000;
    let timer = window.setTimeout(logout, LIMIT_MS);
    const reset = () => { window.clearTimeout(timer); timer = window.setTimeout(logout, LIMIT_MS); };
    const events = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => { window.clearTimeout(timer); events.forEach((e) => window.removeEventListener(e, reset)); };
  }, [logout]);

  useEffect(() => {
    document.title = awaiting > 0 ? `(${awaiting}) CHiUBA Ops` : "CHiUBA Ops";
  }, [awaiting]);

  return (
    <div className="min-h-screen flex bg-gray-50">
      <aside className="w-64 shrink-0 bg-white border-r border-gray-100 flex flex-col">
        <div className="px-5 py-5 flex items-center gap-3 border-b border-gray-100">
          <div className="h-9 w-9 rounded-xl bg-chiuba-green flex items-center justify-center">
            <span className="text-white text-base font-extrabold">C</span>
          </div>
          <div>
            <div className="text-sm font-bold text-chiuba-text leading-tight">CHiUBA</div>
            <div className="text-xs text-chiuba-text-secondary leading-tight">Ops Dashboard</div>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 overflow-y-auto">
          {(showDevTools
            ? [...NAV_SECTIONS, { label: "Developer", items: [{ to: "/dev-edition", label: "Developer Edition", icon: "🧪" }] }]
            : NAV_SECTIONS
          ).map((section) => (
            <div key={section.label} className="mb-5">
              <div className="px-3 text-xs font-bold uppercase tracking-wide text-gray-400 mb-1.5">
                {section.label}
              </div>
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold mb-0.5 transition-colors ${
                      isActive
                        ? "bg-chiuba-green-light text-chiuba-green-dark border border-chiuba-green-border"
                        : "text-chiuba-text-secondary hover:bg-gray-50"
                    }`
                  }
                >
                  <span>{item.icon}</span>
                  {item.label}
                  {item.to === "/support/tickets" && awaiting > 0 && (
                    <span
                      className="ml-auto min-w-[1.5rem] rounded-full bg-red-500 px-2 py-0.5 text-center text-xs font-bold text-white"
                      title={`${awaiting} ticket${awaiting === 1 ? "" : "s"} waiting for a staff reply`}
                    >
                      {awaiting}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="px-3 py-4 border-t border-gray-100">
          <button
            onClick={logout}
            className="w-full text-left rounded-xl px-3 py-2.5 text-sm font-semibold text-chiuba-text-secondary hover:bg-gray-50 transition-colors"
          >
            ↩ Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-y-auto">
        {env && (
          <div
            className={`px-6 py-1.5 text-xs font-bold ${isDeveloperEdition ? "bg-yellow-100 text-yellow-900" : "bg-gray-100 text-chiuba-text-secondary"}`}
            data-testid="environment-strip"
          >
            {isDeveloperEdition ? "DEVELOPER EDITION · test data and test money only" : `Environment: ${env.edition}`}
            {` · database ${env.databaseProject} · payments ${env.paymentProvider}`}
            {me?.version ? ` · build ${me.version.slice(0, 7)}` : ""}
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}
