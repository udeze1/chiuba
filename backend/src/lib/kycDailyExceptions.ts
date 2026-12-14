// KYC Stage 7: the founder's daily KYC exception report.
//
// READ-ONLY. It issues SELECTs only (no insert, update, delete or rpc), never reads or prints an identity number, a name, a hash, a phone number or a document, and
// names a customer only by the first eight characters of the record id (enough to find the record in the admin tools, not enough to identify anyone from the report).
//
// It invents NO policy: there is no "stale after N hours" threshold, because no such number is approved (D-K9). It lists the oldest items first with their age so the
// operator judges them. Counts are reported honestly: a section that cannot be read is reported as `unavailable` and is never shown as zero.
//
// It does not replace reconciliation, the audit-alert pager or the admin KYC queue; it is the one daily look that tells the operator whether any of them needs opening.

export type ExceptionItem = { ref: string; ageHours: number | null; detail: string };
export type ExceptionSection = {
  key: string;
  title: string;
  state: "ok" | "unavailable" | "not_applicable";
  count: number;
  shown: ExceptionItem[];
  note?: string;
};
export type KycDailyExceptionReport = { generatedAt: string; sections: ExceptionSection[]; needsAttention: boolean; unavailableSections: string[] };

const MAX_ITEMS = 20;
const FETCH_LIMIT = 500;
const PROVIDER_LOOKBACK_DAYS = 7;

// A minimal structural type: the real supabase client satisfies it, and the test supplies a stub.
type Result = { data: Array<Record<string, unknown>> | null; error: { message?: string; code?: string } | null; count?: number | null };
export type ExceptionReader = { from: (table: string) => any };

const short = (v: unknown): string => (typeof v === "string" ? v.slice(0, 8) : "unknown");
const ageHours = (v: unknown, now: Date): number | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v.endsWith("Z") || /[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`);
  return Number.isFinite(t) ? Math.max(0, Math.round(((now.getTime() - t) / 3_600_000) * 10) / 10) : null;
};
const oldestFirst = (a: ExceptionItem, b: ExceptionItem) => (b.ageHours ?? -1) - (a.ageHours ?? -1);

async function section(
  key: string, title: string, run: () => Promise<{ count: number; items: ExceptionItem[]; note?: string; notApplicable?: boolean }>,
): Promise<ExceptionSection> {
  try {
    const r = await run();
    if (r.notApplicable) return { key, title, state: "not_applicable", count: 0, shown: [], note: r.note };
    return { key, title, state: "ok", count: r.count, shown: r.items.sort(oldestFirst).slice(0, MAX_ITEMS), note: r.note };
  } catch {
    // The error text is deliberately not carried: it could contain a value. The coded state is enough to tell the operator to look.
    return { key, title, state: "unavailable", count: 0, shown: [], note: "could not be read; treat as unknown, not as zero" };
  }
}

async function select(reader: ExceptionReader, table: string, columns: string, filter: (q: any) => any): Promise<Array<Record<string, unknown>>> {
  const { data, error } = (await filter(reader.from(table).select(columns).limit(FETCH_LIMIT))) as Result;
  if (error) throw new Error("read failed");
  return data ?? [];
}

export async function collectKycDailyExceptions(reader: ExceptionReader, now: Date = new Date()): Promise<KycDailyExceptionReport> {
  const sections: ExceptionSection[] = [];

  sections.push(await section("sanctions_holds", "Customers held for sanctions review", async () => {
    const rows = await select(reader, "kyc_profiles", "user_id, updated_at", q => q.eq("kyc_status", "sanctions_review"));
    return { count: rows.length, items: rows.map(r => ({ ref: short(r.user_id), ageHours: ageHours(r.updated_at, now), detail: "sanctions_review" })) };
  }));

  sections.push(await section("pending_kyc", "Submitted verifications awaiting an administrator", async () => {
    const rows = await select(reader, "kyc_profiles", "user_id, submitted_at", q => q.eq("kyc_status", "pending").not("submitted_at", "is", null));
    return { count: rows.length, items: rows.map(r => ({ ref: short(r.user_id), ageHours: ageHours(r.submitted_at, now), detail: "pending" })) };
  }));

  sections.push(await section("open_identity_conflicts", "Open identity conflict cases", async () => {
    const rows = await select(reader, "identity_conflict_cases", "id, kind, opened_at", q => q.eq("status", "open"));
    return { count: rows.length, items: rows.map(r => ({ ref: short(r.id), ageHours: ageHours(r.opened_at, now), detail: typeof r.kind === "string" ? r.kind : "unknown" })) };
  }));

  sections.push(await section("rejected_without_reason", "Rejected customers with no recorded reason", async () => {
    const rows = await select(reader, "kyc_profiles", "user_id, rejected_at, rejection_reason", q => q.eq("kyc_status", "rejected"));
    const bad = rows.filter(r => typeof r.rejection_reason !== "string" || r.rejection_reason.trim().length === 0);
    return { count: bad.length, items: bad.map(r => ({ ref: short(r.user_id), ageHours: ageHours(r.rejected_at, now), detail: "no_reason" })) };
  }));

  sections.push(await section("provider_history", "Provider verification attempts that did not complete (last 7 days)", async () => {
    const since = new Date(now.getTime() - PROVIDER_LOOKBACK_DAYS * 86_400_000).toISOString();
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await select(reader, "kyc_provider_interactions", "operation, idempotency_key, attempt_number, phase, kyc_outcome, failure_class, requested_at, subject_user_id", q => q.gte("requested_at", since));
    } catch {
      // The durable history is not enabled everywhere (KYC_PROVIDER_HISTORY). An unreadable table is "unknown", never "no failures".
      throw new Error("history unreadable");
    }
    if (rows.length === 0) return { count: 0, items: [], note: "no provider history rows in the window (expected while durable history is not enabled or no live call has been made)" };
    const finished = new Set(rows.filter(r => r.phase === "finished").map(r => `${r.idempotency_key}#${r.attempt_number}`));
    const items: ExceptionItem[] = [];
    for (const r of rows) {
      const k = `${r.idempotency_key}#${r.attempt_number}`;
      if (r.phase === "started" && !finished.has(k)) items.push({ ref: short(r.subject_user_id), ageHours: ageHours(r.requested_at, now), detail: `${String(r.operation)}: started, no finished record` });
      else if (r.phase === "finished" && r.kyc_outcome !== "completed") items.push({ ref: short(r.subject_user_id), ageHours: ageHours(r.requested_at, now), detail: `${String(r.operation)}: ${String(r.kyc_outcome)}/${String(r.failure_class ?? "none")}` });
    }
    return { count: items.length, items };
  }));

  sections.push(await section("unreplayed_audit_fallback", "Audit records waiting in the durable fallback (not yet replayed)", async () => {
    const rows = await select(reader, "admin_audit_fallback", "id, created_at", q => q.is("replayed_at", null));
    return { count: rows.length, items: rows.map(r => ({ ref: short(r.id), ageHours: ageHours(r.created_at, now), detail: "unreplayed" })) };
  }));

  const unavailableSections = sections.filter(s => s.state === "unavailable").map(s => s.key);
  const needsAttention = unavailableSections.length > 0 || sections.some(s => s.state === "ok" && s.count > 0);
  return { generatedAt: now.toISOString(), sections, needsAttention, unavailableSections };
}

export function formatKycDailyExceptions(report: KycDailyExceptionReport): string {
  const lines = [`CHiUBA KYC daily exceptions, generated ${report.generatedAt}`, ""];
  for (const s of report.sections) {
    const head = s.state === "ok" ? `${s.count}` : s.state === "unavailable" ? "UNAVAILABLE (unknown, not zero)" : "not applicable";
    lines.push(`${s.title}: ${head}`);
    for (const i of s.shown) lines.push(`  - ${i.ref}  age ${i.ageHours ?? "?"} h  ${i.detail}`);
    if (s.count > s.shown.length) lines.push(`  ... and ${s.count - s.shown.length} more (oldest shown first)`);
    if (s.note) lines.push(`  note: ${s.note}`);
  }
  lines.push("", report.needsAttention ? "ACTION: open the admin KYC tools for the items above." : "Nothing needs attention in the sections that could be read.");
  return lines.join("\n");
}
