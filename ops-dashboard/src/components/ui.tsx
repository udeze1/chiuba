import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export type CheckStatus = "ok" | "warn" | "critical" | "unknown";

const STATUS_STYLE: Record<CheckStatus, { box: string; dot: string; label: string }> = {
  ok: { box: "bg-chiuba-green-light border-chiuba-green-border", dot: "bg-chiuba-green", label: "OK" },
  warn: { box: "bg-chiuba-yellow-light border-amber-200", dot: "bg-amber-500", label: "Attention" },
  critical: { box: "bg-chiuba-red-light border-red-200", dot: "bg-chiuba-red", label: "Critical" },
  unknown: { box: "bg-gray-50 border-gray-200", dot: "bg-gray-400", label: "Unknown" },
};

export function StatusPill({ status }: { status: CheckStatus }) {
  const s = STATUS_STYLE[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-chiuba-text">
      <span className={`h-2.5 w-2.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  );
}

export function StatusCard({ status, label, summary, footer, to }: { status: CheckStatus; label: string; summary: string; footer?: string; to?: string | null }) {
  const s = STATUS_STYLE[status];
  const body = (
    <div className={`rounded-2xl border p-4 h-full ${s.box} ${to ? "hover:shadow-sm transition-shadow" : ""}`}>
      <div className="flex items-center justify-between mb-1.5">
        <div className="text-xs font-semibold uppercase tracking-wide text-chiuba-text-secondary">{label}</div>
        <StatusPill status={status} />
      </div>
      <div className="text-sm font-semibold text-chiuba-text">{summary}</div>
      {footer && <div className="text-xs text-chiuba-text-secondary mt-1.5">{footer}</div>}
    </div>
  );
  return to ? <Link to={to} className="block">{body}</Link> : body;
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-extrabold text-chiuba-text">{title}</h1>
        {subtitle && <p className="text-sm text-chiuba-text-secondary mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function ErrorBanner({ error }: { error: string | null }) {
  if (!error) return null;
  return <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red font-medium">{error}</div>;
}

export function Empty({ text }: { text: string }) {
  return <div className="py-10 text-center text-sm text-chiuba-text-secondary">{text}</div>;
}

export function Loading() {
  return <div className="py-10 text-center text-sm text-chiuba-text-secondary">Loading…</div>;
}

export function Tabs({ tabs, active, onChange }: { tabs: { key: string; label: string }[]; active: string; onChange: (k: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5 mb-5">
      {tabs.map((t) => (
        <button
          key={t.key}
          onClick={() => onChange(t.key)}
          className={`rounded-xl px-4 py-2 text-sm font-semibold border transition-colors ${
            active === t.key ? "bg-chiuba-green-light text-chiuba-green-dark border-chiuba-green-border" : "bg-white text-chiuba-text-secondary border-gray-200 hover:bg-gray-50"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export const th = "pb-2 pr-3 text-left text-xs font-bold uppercase tracking-wide text-gray-400";
export const td = "py-3 pr-3 align-top";
export const inputCls = "rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text";
export const btnCls = "rounded-xl border border-chiuba-green-border bg-chiuba-green-light px-4 py-2 text-sm font-semibold text-chiuba-green-dark disabled:opacity-60";
