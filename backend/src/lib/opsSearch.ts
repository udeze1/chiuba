// Small pure helpers for admin search inputs.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID_RE.test(v);

// Free text goes into a PostgREST .or() / .ilike() filter. Characters that
// change the filter grammar (comma, parentheses, percent, backslash, asterisk,
// quotes) are removed so a search box cannot alter the query. Length capped.
export function sanitizeSearchTerm(raw: unknown, max = 64): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[,()%\\*"'`;:]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function clampInt(raw: unknown, def: number, min: number, max: number): number {
  const n = parseInt(String(raw ?? ""), 10);
  if (Number.isNaN(n)) return def;
  return Math.min(max, Math.max(min, n));
}

export function parseAmount(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = Number(String(raw).replace(/[,₦\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// Accepts a YYYY-MM-DD or full ISO value; returns an ISO string or null.
// A bare date is read as the start (or end) of that day in Africa/Lagos (UTC+1).
export function parseDateBound(raw: unknown, end: boolean): string | null {
  if (typeof raw !== "string" || !raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = new Date(`${raw}T${end ? "23:59:59.999" : "00:00:00.000"}+01:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
