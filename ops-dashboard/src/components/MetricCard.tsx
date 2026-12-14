import { useState } from "react";
import { Badge } from "./Card";
import { naira, num } from "../lib/format";

export type Metric = {
  key: string; label: string; value: number | null; unit: "count" | "ngn" | "percent" | "hours" | "days" | "ratio" | "months";
  status: "verified" | "partial" | "provisional" | "unavailable"; note?: string; previous?: number | null; changePct?: number | null;
  definition: string; source: string; inventoryId?: string;
};

export function formatMetric(m: Pick<Metric, "value" | "unit">): string {
  if (m.value === null) return "Unavailable";
  switch (m.unit) {
    case "ngn": return naira(m.value);
    case "percent": return `${(m.value * 100).toFixed(m.value !== 0 && Math.abs(m.value) < 0.1 ? 1 : 0)}%`;
    case "hours": return m.value < 1 ? `${Math.round(m.value * 60)} min` : m.value < 48 ? `${m.value.toFixed(1)} h` : `${(m.value / 24).toFixed(1)} days`;
    case "days": return `${m.value.toFixed(1)} days`;
    case "months": return m.value >= 999 ? "Not burning" : `${m.value.toFixed(1)} months`;
    case "ratio": return m.value.toFixed(m.value < 10 ? 2 : 1);
    default: return num(Math.round(m.value));
  }
}

const STATUS: Record<Metric["status"], { tone: "green" | "yellow" | "gray" | "red"; label: string; hint: string }> = {
  verified: { tone: "green", label: "Verified", hint: "Computed from authoritative records." },
  partial: { tone: "yellow", label: "Partial", hint: "Computed from incomplete data. See the note." },
  provisional: { tone: "yellow", label: "Provisional", hint: "Rests on an assumption or on estimated inputs. See the note." },
  unavailable: { tone: "gray", label: "Unavailable", hint: "Cannot be computed yet. The note says what is missing." },
};

// One metric: the value, the change against the previous period, whether it can
// be trusted, and (on demand) exactly how it is defined and where it comes from.
export function MetricCard({ m, compact }: { m: Metric; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const s = STATUS[m.status];
  const change = m.changePct;
  return (
    <div className={`rounded-2xl border p-4 ${m.status === "unavailable" ? "bg-gray-50 border-gray-200" : "bg-white border-gray-100"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-chiuba-text-secondary">{m.label}</div>
        <span title={s.hint}><Badge tone={s.tone}>{s.label}</Badge></span>
      </div>
      <div className={`mt-1.5 font-extrabold ${m.status === "unavailable" ? "text-gray-400 text-lg" : "text-chiuba-text text-2xl"}`}>{formatMetric(m)}</div>
      {change !== null && change !== undefined && (
        <div className={`text-xs font-semibold mt-1 ${change >= 0 ? "text-chiuba-green-dark" : "text-chiuba-red"}`}>
          {change >= 0 ? "▲" : "▼"} {Math.abs(change * 100).toFixed(0)}% vs previous period
        </div>
      )}
      {m.note && !compact && <div className="text-xs text-chiuba-text-secondary mt-1.5">{m.note}</div>}
      <button className="mt-2 text-xs font-semibold text-chiuba-green-dark" onClick={() => setOpen(!open)}>{open ? "Hide definition" : "How is this measured?"}</button>
      {open && (
        <div className="mt-2 rounded-lg bg-gray-50 p-3 text-xs text-chiuba-text space-y-1">
          <div><span className="font-bold">Definition:</span> {m.definition}</div>
          <div><span className="font-bold">Source:</span> {m.source}</div>
          {m.inventoryId && <div><span className="font-bold">Inventory:</span> {m.inventoryId}</div>}
          {m.note && compact && <div><span className="font-bold">Note:</span> {m.note}</div>}
        </div>
      )}
    </div>
  );
}
