import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Intelligence History / Audit-Trail Integrity Repair: live verification.
 *
 * Confirms, against real Supabase data:
 *   1. A single recompute of an existing row (an UPDATE) now succeeds and
 *      produces exactly one new history record (previously: silent failure,
 *      zero history records, live row frozen).
 *   2. Repeated updates produce independent, append-only history records —
 *      no duplicates, no overwrites.
 *   3. The Emergency Fund Debt columns that caused the original drift are
 *      now correctly captured in history.
 *   4. Current live values change exactly as intended by each update, and
 *      nothing else regresses (Trust/Financial Identity still read fine).
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";
import { triggerGroupBehavior } from "../src/lib/groupBehavior";

let passed = 0, failed = 0;
function pass(label: string, detail?: string) { passed++; console.log(`  \x1b[32m✓\x1b[0m ${label}${detail ? ` — ${detail}` : ""}`); }
function fail(label: string, detail?: string) { failed++; console.log(`  \x1b[31m✗\x1b[0m ${label}${detail ? ` — ${detail}` : ""}`); }

// triggerGroupBehavior() fires triggerTrust() internally as fire-and-forget,
// so the trust_engine write can land slightly after triggerGroupBehavior()
// resolves. Poll instead of a fixed sleep so the test isn't flaky.
async function waitUntil(check: () => Promise<boolean>, timeoutMs = 8000, intervalMs = 300): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return true;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return false;
}

async function main() {
  const email = `ZZ_TEST_history_repair_${Date.now()}@chiuba.test`;

  const { data: authUser, error: authErr } = await (supabase as any).auth.admin.createUser({
    email, password: "TestPass123!", email_confirm: true,
  });
  if (authErr || !authUser?.user) { fail("create test auth user", authErr?.message); return finish(); }
  const userId = authUser.user.id;

  try {
    await supabase.from("profiles").update({ full_name: "ZZ_TEST History Repair Verify" }).eq("id", userId);

    const { data: group, error: groupErr } = await supabase
      .from("groups")
      .insert({
        name: "ZZ_TEST History Repair Group", created_by: userId, contribution_amount: 5000,
        contribution_frequency: "monthly", max_members: 5, start_date: new Date().toISOString().slice(0, 10),
        payout_order_type: "automatic", status: "active",
      })
      .select("id").single();
    if (groupErr || !group) { fail("create test group", groupErr?.message); return finish(); }
    pass("create test group", group.id.slice(0, 8));

    const { data: memberRow, error: memberErr } = await supabase.from("group_members").insert({
      group_id: group.id, user_id: userId, role: "leader", status: "completed",
      total_contributions_made: 5, total_contributions_missed: 0, consecutive_on_time: 5,
      payout_position: 3, payout_collected: true,
    }).select("id").single();
    if (memberErr || !memberRow) { fail("create completed test member", memberErr?.message); return finish(); }
    pass("create completed test member");
    const memberId = memberRow.id;

    // ── 1. First compute = INSERT (no history expected yet) ────────────────
    // triggerGroupBehavior() already fires triggerTrust() internally as
    // fire-and-forget — calling triggerTrust() again immediately after would
    // race the same (user_id, window_type) upsert against itself. Wait for
    // the background call to settle instead of invoking it a second time.
    await triggerGroupBehavior(userId);
    await new Promise(r => setTimeout(r, 1500));

    const countGbmHist = async () => {
      const { count } = await (supabase as any)
        .from("group_behavior_metrics_history")
        .select("history_id", { count: "exact", head: true })
        .eq("user_id", userId).eq("window_type", "lifetime");
      return count ?? 0;
    };
    const countTrustHist = async () => {
      const { count } = await (supabase as any)
        .from("trust_engine_history")
        .select("history_id", { count: "exact", head: true })
        .eq("user_id", userId);
      return count ?? 0;
    };

    const afterInsertGbmCount = await countGbmHist();
    const afterInsertTrustCount = await countTrustHist();
    if (afterInsertGbmCount === 0) pass("no history row after initial INSERT (correct — history only fires on UPDATE)");
    else fail("no history row after initial INSERT", `expected 0, got ${afterInsertGbmCount}`);
    if (afterInsertTrustCount === 0) pass("no trust_engine history row after initial INSERT (correct)");
    else fail("no trust_engine history row after initial INSERT", `expected 0, got ${afterInsertTrustCount}`);

    // ── 2. Directly set the exact EF-debt columns that caused the original
    //      drift to a known non-zero value on this test user's own row, then
    //      confirm they round-trip into history. Using a direct update here
    //      (rather than the full EF Debt feature's real insert chain across
    //      group_cycles/group_cycle_contributions/transactions) keeps this
    //      test isolated to exactly what this repair touches: the trigger's
    //      column list, not the EF Debt feature's own business logic (which
    //      is untouched, frozen, and out of scope for this repair). ────────
    const { error: efSeedErr } = await (supabase as any)
      .from("group_behavior_metrics")
      .update({ emergency_fund_debt_events: 7, emergency_fund_debt_outstanding_amount: 12345.67, emergency_fund_debt_penalty: 0.05 })
      .eq("user_id", userId).eq("window_type", "lifetime");
    if (efSeedErr) fail("seed EF-debt columns directly on the test row", efSeedErr.message);
    else pass("seed EF-debt columns directly on the test row");

    // The seed UPDATE above is itself UPDATE #1 (fires the trigger). Its OLD
    // values (pre-seed, all zero) become history row #1 — check that now,
    // then confirm the SEEDED values (7 / 12345.67 / 0.05) get captured as
    // OLD on the *next* update, which is the direct proof this repair set
    // out to establish.
    const gbmHistCountAfterSeed = await countGbmHist();
    if (gbmHistCountAfterSeed === 1) pass("exactly 1 group_behavior_metrics_history row after the seed UPDATE");
    else fail("exactly 1 group_behavior_metrics_history row after the seed UPDATE", `got ${gbmHistCountAfterSeed}`);

    // ── 3. Recompute #1 — a real, previously-frozen UPDATE path. Must
    //      succeed, change updated_at, and capture the seeded EF-debt
    //      values (as OLD) into a second, independent history row ─────────
    const { data: gbmBeforeU1 } = await (supabase as any).from("group_behavior_metrics").select("updated_at").eq("user_id", userId).eq("window_type", "lifetime").maybeSingle();
    await triggerGroupBehavior(userId); // internally also fires triggerTrust() in the background
    const { data: gbmAfterU1 } = await (supabase as any).from("group_behavior_metrics").select("updated_at, circles_completed").eq("user_id", userId).eq("window_type", "lifetime").maybeSingle();

    if (gbmAfterU1?.updated_at && gbmAfterU1.updated_at !== gbmBeforeU1?.updated_at) {
      pass("group_behavior_metrics UPDATE actually changed updated_at (was frozen before the fix)");
    } else {
      fail("group_behavior_metrics UPDATE changed updated_at", `before=${gbmBeforeU1?.updated_at} after=${gbmAfterU1?.updated_at}`);
    }

    const gbmHistCountAfterU1 = await countGbmHist();
    if (gbmHistCountAfterU1 === 2) pass("exactly 2 group_behavior_metrics_history rows after 2 UPDATEs total");
    else fail("exactly 2 group_behavior_metrics_history rows after 2 UPDATEs total", `got ${gbmHistCountAfterU1}`);

    const { data: latestHist } = await (supabase as any)
      .from("group_behavior_metrics_history").select("emergency_fund_debt_events, emergency_fund_debt_outstanding_amount, emergency_fund_debt_penalty")
      .eq("user_id", userId).eq("window_type", "lifetime")
      .order("history_recorded_at", { ascending: false }).limit(1).maybeSingle();
    if (latestHist?.emergency_fund_debt_events === 7 && Number(latestHist.emergency_fund_debt_outstanding_amount) === 12345.67 && Number(latestHist.emergency_fund_debt_penalty) === 0.05) {
      pass("the exact columns that caused the original drift are correctly captured in group_behavior_metrics_history", JSON.stringify(latestHist));
    } else {
      fail("EF-debt columns correctly captured in group_behavior_metrics_history", JSON.stringify(latestHist));
    }

    await waitUntil(async () => (await countTrustHist()) >= 1);
    const trustHistCountAfterU1 = await countTrustHist();
    if (trustHistCountAfterU1 === 1) pass("exactly 1 trust_engine_history row after 1 trust UPDATE");
    else fail("exactly 1 trust_engine_history row after 1 trust UPDATE", `got ${trustHistCountAfterU1}`);

    // ── 4. Recompute #2 — a further UPDATE. Must be append-only: 3 total
    //      gbm history rows, 2 total trust history rows, no duplicates ─────
    // triggerGroupBehavior() already fires triggerTrust() internally as
    // fire-and-forget — calling triggerTrust() again immediately after would
    // race the same (user_id, window_type) upsert against itself. Poll for
    // the background call to settle instead of invoking it a second time.
    await triggerGroupBehavior(userId);
    const gbmHistCountAfterU2 = await countGbmHist();
    await waitUntil(async () => (await countTrustHist()) >= 2);
    const trustHistCountAfterU2 = await countTrustHist();
    if (gbmHistCountAfterU2 === 3) pass("exactly 3 group_behavior_metrics_history rows after 3 UPDATEs total (append-only, no duplicates)");
    else fail("exactly 3 group_behavior_metrics_history rows after 3 UPDATEs total", `got ${gbmHistCountAfterU2}`);
    if (trustHistCountAfterU2 === 2) pass("exactly 2 trust_engine_history rows after 2 trust UPDATEs (append-only, no duplicates)");
    else fail("exactly 2 trust_engine_history rows after 2 trust UPDATEs", `got ${trustHistCountAfterU2}`);

    // Every history_id must be distinct (no row got reused/overwritten).
    const { data: gbmHistRows } = await (supabase as any)
      .from("group_behavior_metrics_history").select("history_id, history_recorded_at")
      .eq("user_id", userId).eq("window_type", "lifetime");
    const distinctIds = new Set((gbmHistRows ?? []).map((r: any) => r.history_id));
    if (distinctIds.size === (gbmHistRows ?? []).length && (gbmHistRows ?? []).length === 3) {
      pass("all group_behavior_metrics_history rows have distinct history_id (no overwrite)");
    } else {
      fail("all group_behavior_metrics_history rows have distinct history_id", JSON.stringify(gbmHistRows));
    }

    // ── 6. Downstream consumers unaffected — trust_engine still reads gbm
    //      correctly, values are sane (not corrupted by the new columns) ───
    const { data: trustRow } = await (supabase as any).from("trust_engine").select("total_circles_completed, circle_multiplier, chiuba_trust_score").eq("user_id", userId).maybeSingle();
    if (trustRow && trustRow.total_circles_completed === 1 && typeof trustRow.chiuba_trust_score === "number") {
      pass("trust_engine still computes correctly downstream of the repaired group_behavior_metrics", `trust_score=${trustRow.chiuba_trust_score}`);
    } else {
      fail("trust_engine still computes correctly downstream", JSON.stringify(trustRow));
    }
  } finally {
    await supabase.from("group_members").delete().eq("user_id", userId);
    const { data: g } = await supabase.from("groups").select("id").eq("created_by", userId);
    for (const gr of g ?? []) {
      await supabase.from("group_emergency_fund_debts").delete().eq("group_id", gr.id);
      await supabase.from("group_cycle_contributions").delete().eq("group_id", gr.id);
      await supabase.from("group_cycles").delete().eq("group_id", gr.id);
      await supabase.from("groups").delete().eq("id", gr.id);
    }
    await (supabase as any).auth.admin.deleteUser(userId);
  }

  finish();
}

function finish() {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
