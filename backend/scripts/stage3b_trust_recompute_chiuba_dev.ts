import "dotenv/config";
import { assertScriptException } from "../tests/guard/scriptException";
// Reaches Chiuba-dev ONLY through the exact-script/exact-project exception registered in tests/guard/approved-script-exceptions.json (dry run approved; apply needs separate founder approval).
// The repository's general test-target guard is left untouched and still refuses the shared development project for every other script.
/**
 * Stage 3B Task 1 — Trust recomputation on Chiuba-dev ONLY, using the EXISTING triggerTrust() unchanged.
 *
 *   DRY RUN (default):  npx ts-node scripts/stage3b_trust_recompute_chiuba_dev.ts          -> real reads, trust_engine writes CAPTURED not performed, events CAPTURED not emitted.
 *   APPLY:              ... --apply                                                         -> trust_engine upserts performed; events STILL captured, never emitted (no notifications).
 *
 * Refuses to run unless SUPABASE_URL is the approved developer project. Never touches Capacity / Group Behaviour / Group Health / Capital / Financial Identity:
 * the only table written (apply mode) is trust_engine, through triggerTrust's own upsert; nothing else is wrapped except to count what it would have done.
 * Output: aggregate JSON + a local per-row comparison file (user ids stay in the local job folder, never in docs).
 */
import fs from "node:fs";
import path from "node:path";
import { DEVELOPER_SUPABASE_REFS, supabaseProjectRef } from "../src/lib/environmentIsolation";
import { supabase } from "../src/lib/supabase";
import * as events from "../src/lib/events";

const APPLY = process.argv.includes("--apply");
const OUT = process.env.CLAUDE_JOB_DIR ? path.join(process.env.CLAUDE_JOB_DIR, "tmp") : process.cwd();
const ref = supabaseProjectRef(process.env.SUPABASE_URL);
if (!ref || !DEVELOPER_SUPABASE_REFS.includes(ref) || process.env.VFD_MOCK_MODE !== "true") { console.error("REFUSED: not the approved developer project, or VFD_MOCK_MODE is not true."); process.exit(2); }
try { assertScriptException(__filename, APPLY); } catch (e) { console.error((e as Error).message); process.exit(2); }

const capturedEvents: Record<string, number> = {};
(events as any).emitEvent = async (p: { eventType: string }) => { capturedEvents[p.eventType] = (capturedEvents[p.eventType] ?? 0) + 1; return { captured: true }; };

const writes: Record<string, number> = {};
let lastRow: any = null;
const capturedRows = new Map<string, any>();   // keyed by user, so parallel workers never mix up rows
const realFrom = supabase.from.bind(supabase);
(supabase as any).from = (table: string) => {
  const q: any = realFrom(table as never);
  const origUpsert = q.upsert?.bind(q);
  if (origUpsert) q.upsert = (row: any, opts: any) => { writes[table] = (writes[table] ?? 0) + 1; if (table === "trust_engine") { lastRow = row; capturedRows.set(row.user_id, row); } return APPLY ? origUpsert(row, opts) : Promise.resolve({ data: null, error: null }); };
  for (const m of ["insert", "update", "delete"]) { const o = q[m]?.bind(q); if (o) q[m] = (...a: any[]) => { writes[`${table}:${m}(UNEXPECTED)`] = (writes[`${table}:${m}(UNEXPECTED)`] ?? 0) + 1; return APPLY ? o(...a) : Promise.resolve({ data: null, error: null }); }; }
  return q;
};

const RANK: Record<string, number> = { emerging: 0, known: 1, trusted: 2, respected: 3, elder: 4 };
const BACKUP_DIR = path.join(require("node:os").homedir(), "chiuba-tools", "backups");
const stateOf = (inp: any[] | null, score: number): string => {
  if (!inp || !Array.isArray(inp) || inp.length === 0) return "no_input_states_recorded";
  const fr = inp.find(e => e.input === "failure_ratio");
  if (!fr || fr.state !== "measured") return "insufficient_failure_ratio";
  if (inp.some(e => e.state !== "measured")) return "insufficient_other_input";
  return score >= 0.40 ? "measured_favourable" : "measured_unfavourable";
};

async function restore(file: string) {
  const saved: any[] = JSON.parse(fs.readFileSync(file, "utf8")); let n = 0;
  for (const r of saved) { const { error } = await supabase.from("trust_engine").upsert(r, { onConflict: "user_id,window_type" }); if (error) throw error; n++; }
  console.log("RESTORED", n, "rows from", file);
}

async function main() {
  const rf = process.argv.find(a => a.startsWith("--restore="));
  if (rf) { if (!APPLY) { console.error("--restore requires --apply (same approval)"); process.exit(2); } return restore(rf.slice(10)); }
  const { triggerTrust } = await import("../src/lib/trust");
  const before: any[] = []; for (let from = 0; ; from += 1000) { const { data, error } = await supabase.from("trust_engine").select("*").eq("window_type", "30_day").order("user_id").range(from, from + 999); if (error) throw error; before.push(...(data ?? [])); if (!data || data.length < 1000) break; }
  if (APPLY) { const bk = path.join(BACKUP_DIR, `trust_engine_before_recompute_${new Date().toISOString().replace(/[:.]/g, "-")}.json`); fs.mkdirSync(BACKUP_DIR, { recursive: true }); fs.writeFileSync(bk, JSON.stringify(before)); const back = JSON.parse(fs.readFileSync(bk, "utf8")); if (back.length !== before.length) throw new Error("backup verification failed"); console.log("BACKUP_WRITTEN", bk, back.length); }
  // Each user's recompute is independent (it reads that user's rows and writes that user's trust_engine row), so a small worker pool is safe and turns a 2+ hour sequential run over a slow link into minutes.
  const rows: any[] = new Array(before.length); let errors = 0; let cursor = 0;
  const work = async () => { for (;;) { const idx = cursor++; if (idx >= before.length) return; const b = before[idx];
    try { await triggerTrust(b.user_id); } catch { errors++; }
    const n = capturedRows.get(b.user_id) ?? null; capturedRows.delete(b.user_id);
    rows[idx] = ({ user_id: b.user_id, old_score: Number(b.chiuba_trust_score), old_band: b.trust_band, old_state: stateOf(b.inputs_snapshot?.evidence?.input_states?.inputs ?? null, Number(b.chiuba_trust_score)), old_ef_applied: b.ef_debt_penalty_events_applied,
      new_score: n ? Number(n.chiuba_trust_score) : null, new_band: n?.trust_band ?? null, new_state: n ? stateOf(n.inputs_snapshot?.evidence?.input_states?.inputs ?? null, Number(n.chiuba_trust_score)) : "no_row_produced", new_ef_applied: n?.ef_debt_penalty_events_applied ?? null, new_ef_penalty_this_run: n?.inputs_snapshot?.input_ef_debt_penalty ?? null, new_early_payout: n?.early_payout ?? null, old_early_payout: b.early_payout, old_ea: b.emergency_access, new_ea: n?.emergency_access ?? null, old_loan: Number(b.emergency_loan_limit ?? 0), new_loan: Number(n?.emergency_loan_limit ?? 0), cold: n?.is_cold_start ?? null });
  } };
  await Promise.all(Array.from({ length: Math.max(1, Number(process.env.RECOMPUTE_CONCURRENCY ?? 8)) }, work));
  const count = (xs: string[]) => xs.reduce((a: Record<string, number>, k) => ((a[k] = (a[k] ?? 0) + 1), a), {});
  const produced = rows.filter(r => r.new_score !== null);
  const summary = {
    mode: APPLY ? "APPLY" : "DRY_RUN", project: ref, rows: before.length, produced: produced.length, errors, writes_attempted: writes, events_captured_not_emitted: capturedEvents,
    old_by_state: count(rows.map(r => r.old_state)), new_by_state: count(rows.map(r => r.new_state)),
    transitions_old_to_new_state: count(rows.map(r => `${r.old_state} -> ${r.new_state}`)),
    band_changed: produced.filter(r => r.old_band !== r.new_band).length,
    band_transitions: count(produced.filter(r => r.old_band !== r.new_band).map(r => `${r.old_band} -> ${r.new_band}`)),
    score_up_gt_0_02: produced.filter(r => r.new_score - r.old_score > 0.02).length, score_down_gt_0_02: produced.filter(r => r.new_score - r.old_score < -0.02).length, score_unchanged_within_0_001: produced.filter(r => Math.abs(r.new_score - r.old_score) <= 0.001).length,
    early_payout_changed: produced.filter(r => r.old_early_payout !== r.new_early_payout).length,
    ef_penalty_newly_applied_rows: produced.filter(r => (r.new_ef_penalty_this_run ?? 0) > 0).length, ef_penalty_newly_applied_total: produced.reduce((s, r) => s + (r.new_ef_penalty_this_run ?? 0), 0),
    reconciliation: { rows: rows.length, score_up_gt_0_02: produced.filter(r => r.new_score - r.old_score > 0.02).length, score_down_gt_0_02: produced.filter(r => r.new_score - r.old_score < -0.02).length, score_within_0_02: produced.filter(r => Math.abs(r.new_score - r.old_score) <= 0.02).length, band_up: produced.filter(r => RANK[r.new_band] > RANK[r.old_band]).length, band_down: produced.filter(r => RANK[r.new_band] < RANK[r.old_band]).length, band_same: produced.filter(r => r.new_band === r.old_band).length },
    capability_granted_while_insufficient: produced.filter(r => r.new_state.startsWith("insufficient") && (r.new_early_payout || r.new_ea || r.new_loan > 0)).length,
    capabilities_old_vs_new: { early_payout_true_old: rows.filter(r => r.old_early_payout).length, early_payout_true_new: produced.filter(r => r.new_early_payout).length, emergency_access_true_old: rows.filter(r => r.old_ea).length, emergency_access_true_new: produced.filter(r => r.new_ea).length, loan_limit_gt0_old: rows.filter(r => r.old_loan > 0).length, loan_limit_gt0_new: produced.filter(r => r.new_loan > 0).length },
    favourable_created_from_unknown: produced.filter(r => r.new_state.startsWith("insufficient") && r.new_band && ["trusted", "respected", "elder"].includes(r.new_band)).length,
  };
  fs.writeFileSync(path.join(OUT, `trust_recompute_${APPLY ? "apply" : "dry"}_rows.json`), JSON.stringify(rows));
  fs.writeFileSync(path.join(OUT, `trust_recompute_${APPLY ? "apply" : "dry"}_summary.json`), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
