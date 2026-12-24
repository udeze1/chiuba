// Interim HUMAN review (not a monitoring engine): money in and out, plus the checks for deferred findings FG-08, 09, 13, 15, 21 and 23. Pure: rows in, text out. It changes nothing and decides nothing.
export type Tx = { id: string; transaction_type: string; status: string; total_amount: number; initiated_by: string | null; created_at: string; metadata: Record<string, unknown> | null };
export type ReviewRows = { transactions: Tx[]; amlCases: { id: string; user_id: string; case_status: string; updated_at?: string | null }[]; admins: { user_id: string; role: string }[] };

const ref = (id: string | null | undefined) => (id ? id.slice(0, 8) : "UNKNOWN");
const naira = (n: number) => `NGN ${Number(n).toLocaleString("en-NG")}`;
const destination = (t: Tx) => { const m = t.metadata ?? {}; return m.bank_code && m.bank_account_number ? `${m.bank_code}:${m.bank_account_number}` : null; };
const masked = (d: string) => `${d.split(":")[0]} ****${d.slice(-4)}`;
const DAY = 86_400_000;

export function buildInterimReview(rows: ReviewRows, now: Date = new Date()): { text: string; exceptions: number } {
  const out: string[] = []; let exceptions = 0;
  const since = now.getTime() - DAY;
  const recent = rows.transactions.filter(t => new Date(t.created_at).getTime() >= since);
  const section = (title: string, lines: string[], isException = false) => { if (isException) exceptions += lines.length; out.push(`\n## ${title} (${lines.length})`, ...(lines.length ? lines.map(l => `- ${l}`) : ["- none"])); };
  const line = (t: Tx) => `${ref(t.id)} customer ${ref(t.initiated_by)} ${naira(t.total_amount)} ${t.status}${destination(t) ? ` to ${masked(destination(t)!)}` : ""}`;

  const deposits = recent.filter(t => t.transaction_type === "deposit"), withdrawals = recent.filter(t => t.transaction_type === "withdrawal");
  section("Money in, last 24 hours (FG-08: read every line)", deposits.map(line));
  section("Money out to banks, last 24 hours", withdrawals.map(line));
  section("EXCEPTION: money in, then out by the same customer within 24 hours", withdrawals.filter(w => deposits.some(d => d.initiated_by === w.initiated_by && d.created_at <= w.created_at)).map(line), true);
  const users = new Map<string, Set<string>>();
  for (const t of rows.transactions) { const d = destination(t); if (t.transaction_type === "withdrawal" && d && t.initiated_by) (users.get(d) ?? users.set(d, new Set()).get(d)!).add(t.initiated_by); }
  section("EXCEPTION: one bank destination used by more than one customer", [...users].filter(([, u]) => u.size > 1).map(([d, u]) => `${masked(d)}: customers ${[...u].map(ref).join(", ")}`), true);
  section("EXCEPTION: incomplete records", rows.transactions.filter(t => (t.transaction_type === "withdrawal" && !destination(t)) || ((t.transaction_type === "withdrawal" || t.transaction_type === "deposit") && !t.initiated_by)).map(line), true);
  section("EXCEPTION: pending for more than 24 hours", rows.transactions.filter(t => (t.status === "pending" || t.status === "processing") && new Date(t.created_at).getTime() < since).map(t => `${line(t)} since ${t.created_at.slice(0, 10)} (${t.transaction_type})`), true);

  section("FG-13: held for review, and how each ended", rows.transactions.filter(t => t.metadata?.requiresManualReview === true || t.metadata?.rejectedBy || t.metadata?.releasedBy || t.metadata?.cancelledBy).map(line));
  const open = new Map<string, number>();
  for (const c of rows.amlCases) if (!["cleared", "closed"].includes(c.case_status)) open.set(c.user_id, (open.get(c.user_id) ?? 0) + 1);
  section("EXCEPTION FG-09: more than one open AML case for one customer", [...open].filter(([, n]) => n > 1).map(([u, n]) => `customer ${ref(u)}: ${n}`), true);
  section("FG-21: AML cases cleared in the last 31 days (each adds Trust)", rows.amlCases.filter(c => c.case_status === "cleared" && c.updated_at && new Date(c.updated_at).getTime() >= now.getTime() - 31 * DAY).map(c => `${ref(c.id)} customer ${ref(c.user_id)}`));
  section("FG-15 and FG-23: active staff accounts (expected: only the founder)", rows.admins.map(a => `${ref(a.user_id)} role ${a.role}`));
  if (rows.admins.length !== 1) { exceptions += 1; out.push(`- EXCEPTION: ${rows.admins.length} active staff accounts`); }

  return { exceptions, text: [`# Chiuba daily review, ${now.toISOString()}`, `Exceptions to investigate: ${exceptions}`, ...out, "\nReviewed by: ______   Date: ______   Action on each exception: ______"].join("\n") };
}
