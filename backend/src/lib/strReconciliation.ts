import { supabase } from "./supabase";
import { generateStr, writeAuditLog } from "./compliance";

// W44: find AML cases that SHOULD have an STR draft and do not (the draft write failed, or the process died between the case and the draft), and re-draft them.
// Eligibility mirrors what the system already does automatically: an auto-escalated case at priority >= 4 (CRITICAL; fraud.ts and sanctionsScreening.ts both draft one at creation).
// Only UNDECIDED cases (open / investigating / escalated) are eligible: a case a person has closed is a decision and is never re-drafted. Any existing str_reports row for the case (draft, escalated, submitted,
// dismissed) means "not missing". Idempotent: generateStr itself refuses a second draft for the same case. Drafts are drafts: nothing is submitted, filed or sent, and no deadline is implied.
// NOT SCHEDULED: running it automatically (cadence, who is paged when it finds something) is a founder decision; see the closure register. Call it manually or from a job once that decision is made.
export const STR_AUTO_PRIORITY = 4;
const UNDECIDED = ["open", "investigating", "escalated"];
const PAGE = 500;
type CaseRow = { id: string; user_id: string; reason: string | null; priority: number; linked_risk_score: number | null; metadata: Record<string, unknown> | null };
export type StrReconcileResult = { checked: number; missing: string[]; redraftAttempted: string[]; error?: string };

export async function reconcileMissingStrDrafts(opts: { redraft?: boolean } = {}): Promise<StrReconcileResult> {
  const result: StrReconcileResult = { checked: 0, missing: [], redraftAttempted: [] };
  const { data: cases, error } = await supabase.from("aml_cases").select("id, user_id, reason, priority, linked_risk_score, metadata").in("case_status", UNDECIDED).gte("priority", STR_AUTO_PRIORITY).order("created_at", { ascending: true }).limit(PAGE);
  if (error || !Array.isArray(cases)) { result.error = error?.message ?? "aml_cases unreadable"; return result; }   // unreadable is reported, never treated as "nothing missing"
  const eligible = (cases as CaseRow[]).filter(c => (c.metadata ?? {}).auto_escalated === true);
  result.checked = eligible.length;
  if (eligible.length === 0) return result;
  const { data: drafts, error: draftError } = await supabase.from("str_reports").select("risk_reference_id").in("risk_reference_id", eligible.map(c => c.id));
  if (draftError || !Array.isArray(drafts)) { result.error = draftError?.message ?? "str_reports unreadable"; return result; }
  const have = new Set((drafts as { risk_reference_id: string }[]).map(d => d.risk_reference_id));
  const missing = eligible.filter(c => !have.has(c.id));
  result.missing = missing.map(c => c.id);
  if (opts.redraft === false) return result;
  for (const c of missing) {
    const m = c.metadata ?? {};
    const detections = Array.isArray(m.detections) ? (m.detections as { pattern?: string }[]).map(d => d.pattern).filter((p): p is string => !!p) : [];
    const patterns = detections.length > 0 ? detections : String(m.patterns ?? "").split(",").map(s => s.trim()).filter(Boolean);
    const evidence = Array.isArray(m.evidence) ? (m.evidence as unknown[]).map(String) : [];
    await writeAuditLog({ action: "str_draft_reconciled", userId: c.user_id, entityId: c.id, entityType: "aml_case", metadata: { reason: "no STR draft existed for this undecided critical case", priority: c.priority } }).catch(e => console.error("[COMPLIANCE] str_draft_reconciled audit failed:", (e as Error).message));
    await generateStr({ userId: c.user_id, amlCaseId: c.id, reason: `Reconciled (no draft was recorded at escalation): ${c.reason ?? "auto-escalated"}`, patterns, evidence, riskScore: Number(c.linked_risk_score ?? 0) });
    result.redraftAttempted.push(c.id);
  }
  return result;
}

// ── W46: scheduled run + missed-run watchdog on the EXISTING scheduler ────────────────────────────────────────────
// INERT BY DEFAULT: both jobs report status "skipped" (never "completed") unless STR_RECONCILIATION_ENABLED === "true", and production refuses that switch unless the founder lists it in LAUNCH_ACTIVATIONS_APPROVED.
// CADENCE IS A PLACEHOLDER pending founder decision D-W44-1 (hourly run, 6-hour watchdog window); who is paged is the existing essential-job page (active admins), also D-W44-1/D-W44-2. NOT VERIFIED until a real run and a real page are shown.
export const STR_RECONCILE_JOB = "str_draft_reconciliation";
export const STR_RECONCILE_WATCHDOG_JOB = "str_draft_reconciliation_watchdog";
export const STR_RECONCILE_CRON = "25 * * * *";
export const STR_RECONCILE_WATCHDOG_CRON = "50 */2 * * *";
export const STR_RECONCILE_WATCHDOG_WINDOW_HOURS = 6;
export const STR_RECONCILE_FAILED_MARKER = "STR_RECONCILIATION_FAILED";
export const STR_STILL_MISSING_MARKER = "STR_DRAFTS_STILL_MISSING";
export const strReconciliationEnabled = (env: Record<string, string | undefined> = process.env): boolean => env.STR_RECONCILIATION_ENABLED === "true";
type JobOutcome = { success: boolean; skipped?: boolean; errors: string[] };

export async function runStrReconciliationJob(env: Record<string, string | undefined> = process.env): Promise<JobOutcome> {
  if (!strReconciliationEnabled(env)) return { success: true, skipped: true, errors: ["SKIPPED_FEATURE_DISABLED: STR_RECONCILIATION_ENABLED is not \"true\"; missed STR drafts are NOT being checked"] };
  try {
    const first = await reconcileMissingStrDrafts();
    if (first.error) return { success: false, errors: [`${STR_RECONCILE_FAILED_MARKER}: ${first.error}; missed STR drafts have NOT been checked`] };
    if (first.missing.length === 0) return { success: true, errors: [] };
    const after = await reconcileMissingStrDrafts({ redraft: false });
    if (after.error) return { success: false, errors: [`${STR_RECONCILE_FAILED_MARKER}: ${after.error}; the re-draft could not be confirmed`] };
    if (after.missing.length > 0) return { success: false, errors: [`${STR_STILL_MISSING_MARKER}: ${after.missing.length} critical AML case(s) still have no STR draft after a re-draft attempt (case ids: ${after.missing.slice(0, 10).join(", ")})`] };
    return { success: true, errors: [] };   // the gap was found AND repaired; each repair is audited as str_draft_reconciled
  } catch (e) { return { success: false, errors: [`${STR_RECONCILE_FAILED_MARKER}: ${(e as Error).message}; missed STR drafts have NOT been checked`] }; }
}

/** True when a scheduler_runs row proves the reconciliation ran to the end. A skipped run (switch off) proves nothing. */
export function proveReconciliationExecuted(row: { status: string; errors: unknown }): boolean {
  if (row.status === "completed") return true;
  if (row.status !== "failed") return false;
  return Array.isArray(row.errors) && String(row.errors[0] ?? "").startsWith(STR_STILL_MISSING_MARKER);   // it executed and reported a real gap
}

export async function verifyStrReconciliationCoverage(env: Record<string, string | undefined> = process.env, now: Date = new Date(), windowHours = STR_RECONCILE_WATCHDOG_WINDOW_HOURS): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  if (!strReconciliationEnabled(env)) return { ok: true, skipped: true, reason: "SKIPPED_FEATURE_DISABLED: the STR reconciliation is not expected to run, so its execution was not verified" };
  const since = new Date(now.getTime() - windowHours * 3_600_000).toISOString();
  const { data, error } = await supabase.from("scheduler_runs").select("status, errors, started_at").eq("job_name", STR_RECONCILE_JOB).gte("started_at", since).order("started_at", { ascending: false });
  if (error) return { ok: false, reason: `could not read the run log (${error.message}); the STR reconciliation's execution cannot be confirmed` };
  const rows = data ?? [];
  if (rows.some(proveReconciliationExecuted)) return { ok: true };
  return { ok: false, reason: rows.length === 0 ? `the STR reconciliation has not started in the last ${windowHours} hours (missed execution); missed STR drafts have NOT been checked` : `the STR reconciliation started ${rows.length} time(s) in the last ${windowHours} hours but none completed (${rows.map(r => r.status).join(", ")}); missed STR drafts have NOT been checked` };
}
