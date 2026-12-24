export const naira = (n: number | null | undefined): string =>
  n === null || n === undefined || Number.isNaN(Number(n)) ? "—" : `₦${Math.round(Number(n)).toLocaleString("en-NG")}`;

export const num = (n: number | null | undefined): string =>
  n === null || n === undefined || Number.isNaN(Number(n)) ? "—" : Number(n).toLocaleString("en-NG");

export const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString() : "—");

export const shortId = (id: string | null | undefined): string => (id ? `${id.slice(0, 8)}…` : "—");

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
