import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Cycle/Circle Semantic Correction: live verification.
 *
 * Confirms the renamed group_behavior_metrics / trust_engine /
 * financial_identities / financial_identity_snapshots columns (and their
 * *_history mirror tables) are actually written to and read from correctly
 * end-to-end after the 20260915 migration, and that a completed group
 * member correctly produces circles_completed = 1 propagated all the way
 * into trust_engine.total_circles_completed and
 * financial_identities.total_circles_completed.
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";
import { triggerGroupBehavior } from "../src/lib/groupBehavior";
import { triggerTrust } from "../src/lib/trust";
import { computeFinancialIdentity } from "../src/lib/financialIdentity";

let passed = 0, failed = 0;
function pass(label: string, detail?: string) { passed++; console.log(`  \x1b[32m✓\x1b[0m ${label}${detail ? ` — ${detail}` : ""}`); }
function fail(label: string, detail?: string) { failed++; console.log(`  \x1b[31m✗\x1b[0m ${label}${detail ? ` — ${detail}` : ""}`); }

async function main() {
  const suffix = Date.now();
  const email = `ZZ_TEST_circle_verify_${suffix}@chiuba.test`;

  const { data: authUser, error: authErr } = await (supabase as any).auth.admin.createUser({
    email, password: "TestPass123!", email_confirm: true,
  });
  if (authErr || !authUser?.user) { fail("create test auth user", authErr?.message); return finish(); }
  const userId = authUser.user.id;

  try {
    await supabase.from("profiles").update({ full_name: "ZZ_TEST Circle Verify" }).eq("id", userId);

    const { data: group, error: groupErr } = await supabase
      .from("groups")
      .insert({
        name: "ZZ_TEST Circle Verify Group", created_by: userId, contribution_amount: 5000,
        contribution_frequency: "monthly", max_members: 5, start_date: new Date().toISOString().slice(0, 10),
        payout_order_type: "automatic", status: "active",
      })
      .select("id").single();
    if (groupErr || !group) { fail("create test group", groupErr?.message); return finish(); }
    pass("create test group", group.id.slice(0, 8));

    const { error: memberErr } = await supabase.from("group_members").insert({
      group_id: group.id, user_id: userId, role: "leader", status: "completed",
      total_contributions_made: 5, total_contributions_missed: 0, consecutive_on_time: 5,
      payout_position: 3, payout_collected: true,
    });
    if (memberErr) { fail("create completed test member", memberErr.message); return finish(); }
    pass("create completed test member", "1 completed circle");

    // ── Group Behavior ────────────────────────────────────────────────────
    await triggerGroupBehavior(userId);

    const { data: gbm } = await (supabase as any)
      .from("group_behavior_metrics")
      .select("circles_completed, circle_multiplier, minimum_circles_reached, group_behavior_score")
      .eq("user_id", userId).eq("window_type", "lifetime").maybeSingle();

    if (!gbm) fail("group_behavior_metrics row written");
    else {
      pass("group_behavior_metrics row written");
      if (gbm.circles_completed === 1) pass("circles_completed", "1"); else fail("circles_completed", `expected 1, got ${gbm.circles_completed}`);
      if (gbm.circle_multiplier === 1.0) pass("circle_multiplier", "1.0"); else fail("circle_multiplier", `expected 1.0, got ${gbm.circle_multiplier}`);
      if (gbm.minimum_circles_reached === true) pass("minimum_circles_reached", "true"); else fail("minimum_circles_reached", `expected true, got ${gbm.minimum_circles_reached}`);
    }

    // Verify the history mirror table picked up a row with the new column names on the second recompute (UPDATE fires the trigger).
    const { data: gbmBefore } = await (supabase as any).from("group_behavior_metrics").select("id, updated_at").eq("user_id", userId).eq("window_type", "lifetime").maybeSingle();
    await triggerGroupBehavior(userId);
    const { data: gbmAfter } = await (supabase as any).from("group_behavior_metrics").select("id, updated_at").eq("user_id", userId).eq("window_type", "lifetime").maybeSingle();
    console.log(`      [debug] gbm before=${JSON.stringify(gbmBefore)} after=${JSON.stringify(gbmAfter)}`);
    const { data: gbmHist, error: gbmHistErr } = await (supabase as any)
      .from("group_behavior_metrics_history")
      .select("circles_completed, circle_multiplier")
      .eq("user_id", userId).eq("window_type", "lifetime")
      .order("history_recorded_at", { ascending: false }).limit(1).maybeSingle();
    if (gbmHist && gbmHist.circles_completed === 1 && gbmHist.circle_multiplier === 1.0) {
      pass("group_behavior_metrics_history row uses renamed columns", `circles_completed=${gbmHist.circles_completed}`);
    } else {
      fail("group_behavior_metrics_history row uses renamed columns", `data=${JSON.stringify(gbmHist)} error=${JSON.stringify(gbmHistErr)}`);
    }

    // ── Trust ────────────────────────────────────────────────────────────
    await triggerTrust(userId);
    const { data: trustRow } = await (supabase as any)
      .from("trust_engine")
      .select("total_circles_completed, circle_multiplier, minimum_circles_completed")
      .eq("user_id", userId).maybeSingle();
    if (!trustRow) fail("trust_engine row written");
    else {
      pass("trust_engine row written");
      if (trustRow.total_circles_completed === 1) pass("trust_engine.total_circles_completed", "1"); else fail("trust_engine.total_circles_completed", `expected 1, got ${trustRow.total_circles_completed}`);
      if (trustRow.circle_multiplier === 1.0) pass("trust_engine.circle_multiplier", "1.0"); else fail("trust_engine.circle_multiplier", `expected 1.0, got ${trustRow.circle_multiplier}`);
      if (trustRow.minimum_circles_completed === true) pass("trust_engine.minimum_circles_completed", "true"); else fail("trust_engine.minimum_circles_completed", `expected true, got ${trustRow.minimum_circles_completed}`);
    }

    await triggerTrust(userId);
    const { data: trustHist, error: trustHistErr } = await (supabase as any)
      .from("trust_engine_history")
      .select("total_circles_completed, circle_multiplier")
      .eq("user_id", userId)
      .order("history_recorded_at", { ascending: false }).limit(1).maybeSingle();
    if (trustHist && trustHist.total_circles_completed === 1) {
      pass("trust_engine_history row uses renamed columns", `total_circles_completed=${trustHist.total_circles_completed}`);
    } else {
      fail("trust_engine_history row uses renamed columns", `data=${JSON.stringify(trustHist)} error=${JSON.stringify(trustHistErr)}`);
    }

    // ── Financial Identity ───────────────────────────────────────────────
    await computeFinancialIdentity(userId, "manual_verification");
    const { data: fiRow } = await supabase
      .from("financial_identities")
      .select("total_circles_completed")
      .eq("user_id", userId).maybeSingle();
    if (fiRow && (fiRow as any).total_circles_completed === 1) {
      pass("financial_identities.total_circles_completed", "1");
    } else {
      fail("financial_identities.total_circles_completed", JSON.stringify(fiRow));
    }

    const { data: snapRow } = await supabase
      .from("financial_identity_snapshots")
      .select("circles_completed")
      .eq("user_id", userId).order("snapshot_date", { ascending: false }).limit(1).maybeSingle();
    if (snapRow && (snapRow as any).circles_completed === 1) {
      pass("financial_identity_snapshots.circles_completed", "1");
    } else {
      fail("financial_identity_snapshots.circles_completed", JSON.stringify(snapRow));
    }
  } finally {
    // Cleanup
    await supabase.from("group_members").delete().eq("user_id", userId);
    const { data: g } = await supabase.from("groups").select("id").eq("created_by", userId);
    for (const gr of g ?? []) await supabase.from("groups").delete().eq("id", gr.id);
    await (supabase as any).auth.admin.deleteUser(userId);
  }

  finish();
}

function finish() {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
