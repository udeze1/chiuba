import type { ReactNode } from "react";

export function Card({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
      {(title || action) && (
        <div className="flex items-center justify-between mb-4">
          {title && <h3 className="text-sm font-bold text-chiuba-text">{title}</h3>}
          {action}
        </div>
      )}
      {children}
    </div>
  );
}

export function StatTile({
  label,
  value,
  tone = "default",
  hint,
}: {
  label: string;
  value: string | number;
  tone?: "default" | "green" | "red" | "yellow";
  hint?: string;
}) {
  const toneClasses: Record<string, string> = {
    default: "bg-white border-gray-100",
    green: "bg-chiuba-green-light border-chiuba-green-border",
    red: "bg-chiuba-red-light border-red-200",
    yellow: "bg-chiuba-yellow-light border-amber-200",
  };
  const valueClasses: Record<string, string> = {
    default: "text-chiuba-text",
    green: "text-chiuba-green-dark",
    red: "text-chiuba-red",
    yellow: "text-amber-700",
  };

  return (
    <div className={`rounded-2xl border p-4 ${toneClasses[tone]}`}>
      <div className="text-xs font-semibold text-chiuba-text-secondary uppercase tracking-wide mb-1.5">
        {label}
      </div>
      <div className={`text-2xl font-extrabold ${valueClasses[tone]}`}>{value}</div>
      {hint && <div className="text-xs text-chiuba-text-secondary mt-1">{hint}</div>}
    </div>
  );
}

export function Badge({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "green" | "red" | "yellow" | "gray" }) {
  const classes: Record<string, string> = {
    default: "bg-gray-100 text-gray-700",
    green: "bg-chiuba-green-light text-chiuba-green-dark border border-chiuba-green-border",
    red: "bg-chiuba-red-light text-chiuba-red border border-red-200",
    yellow: "bg-chiuba-yellow-light text-amber-700 border border-amber-200",
    gray: "bg-gray-100 text-gray-500",
  };
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold ${classes[tone]}`}>
      {children}
    </span>
  );
}

// Shown above the health tiles whenever the snapshot is missing, stale or has
// unknown components, so missing data can never read as healthy.
export function DataStatusBanner({ status, age }: { status: { hasSnapshot: boolean; stale: boolean; unknown: string[] } | null; age: string }) {
  if (!status) return null;
  if (status.hasSnapshot && !status.stale && status.unknown.length === 0) return null;
  const lines: string[] = [];
  if (!status.hasSnapshot) lines.push("No health snapshot has been computed yet.");
  else if (status.stale) lines.push(`Health snapshot is stale (computed ${age}). The scores below may not reflect the current system.`);
  if (status.unknown.length > 0) lines.push(`Not measurable right now: ${status.unknown.join("; ")}.`);
  return (
    <div className="mb-4 rounded-xl bg-chiuba-yellow-light border border-amber-200 px-4 py-3 text-sm text-amber-800 font-medium">
      {lines.map((l) => <div key={l}>{l}</div>)}
    </div>
  );
}
