/**
 * CHiUBA — Intelligence History & Reproducibility Proof
 *
 * Live-verifies the two guarantees the 2026-07-20 history-hardening migrations
 * (20260720_intelligence_history_hardening.sql, 20260720b_metrics_capacity_inputs_snapshot.sql)
 * exist to provide:
 *
 *   1. Rule versioning: a rule_definitions row's weight can change without
 *      losing the exact prior value — the closed version is preserved,
 *      byte-for-byte, in rule_definitions_history forever.
 *
 *   2. Score history: every time behavioral_metrics / capacity_metrics /
 *      trust_engine / group_behavior_metrics gets recomputed and overwritten,
 *      the state that existed immediately before is preserved exactly in the
 *      matching _history table — nothing is silently lost.
 *
 * Note on scope: rule_definitions.signal_value is not read by any live scoring
 * code today (confirmed during this review — behavioral_signals.adjusted_signal
 * bakes the value in permanently at emission time, and metrics/trust computation
 * only ever reads behavioral_signals, never rule_definitions). So "recompute a
 * historical score using historical rule versions" doesn't correspond to a real
 * code path yet — there's nothing that re-reads rule weights at score time.
 * What this script proves instead, honestly: (a) the rule_definitions
 * versioning mechanism itself is correct and durable, independent of whether
 * anything consumes it yet, and (b) every real score computation in this
 * codebase is both deterministic (recomputing from unchanged inputs yields the
 * identical number) and non-destructive (the pre-recompute state is always
 * recoverable from *_history, never just overwritten and gone).
 *
 * Run: npx ts-node --transpile-only scripts/verify_intelligence_reproducibility.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";
import { triggerMetrics } from "../src/lib/metrics";
import { triggerCapacity } from "../src/lib/capacity";
import { triggerTrust } from "../src/lib/trust";
import { triggerGroupBehavior } from "../src/lib/groupBehavior";

let failures = 0;

function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) {
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}`);
    if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Step A — rule_definitions versioning
// ═══════════════════════════════════════════════════════════════════════════
async function verifyRuleVersioning() {
  console.log("\n[A] rule_definitions versioning — CONTRIBUTION_SUCCESS (a1b2c3d4-0001)");
  const ruleId = "a1b2c3d4-0001-0000-0000-000000000001";

  const { data: before } = await supabase
    .from("rule_definitions")
    .select("version, signal_value, effective_from")
    .eq("id", ruleId)
    .single();
  if (!before) { check("rule exists", false); return; }

  const originalValue = before.signal_value;
  const versionBefore  = before.version;

  // Simulate a real weight change the way a future decay/admin path would —
  // no such caller exists in application code today (confirmed live during
  // this review), so this exercises the trigger mechanism directly. Going
  // through supabase-js/PostgREST (not raw SQL) means the app.change_reason
  // session GUC set in the migration's own tests isn't reachable here —
  // PostgREST doesn't guarantee the same pooled connection across calls —
  // so this exercises the COALESCE fallback ('admin_rule_update') by design.
  const testValue = Number((Math.random() * 0.5 + 0.1).toFixed(6));
  const { data: after } = await supabase
    .from("rule_definitions")
    .update({ signal_value: testValue })
    .eq("id", ruleId)
    .select("version, signal_value, effective_from")
    .single();

  check("live row version incremented", after!.version === versionBefore + 1,
    { versionBefore, versionAfter: after?.version });
  check("live row signal_value updated", Number(after!.signal_value) === testValue);

  const { data: historyRow } = await supabase
    .from("rule_definitions_history")
    .select("version, signal_value, valid_to")
    .eq("id", ruleId)
    .order("history_recorded_at", { ascending: false })
    .limit(1)
    .single();

  check("closed version preserved exactly in history", historyRow?.version === versionBefore
    && Number(historyRow?.signal_value) === Number(originalValue),
    { historyRow, expectedValue: originalValue });

  // Restore original value — this is itself a real, honest version bump
  // (not a rollback hack), and proves the chain keeps extending correctly.
  const { data: restored } = await supabase
    .from("rule_definitions")
    .update({ signal_value: originalValue })
    .eq("id", ruleId)
    .select("version, signal_value")
    .single();

  check("restore creates a further new version (chain keeps extending)",
    restored!.version === versionBefore + 2 && Number(restored!.signal_value) === Number(originalValue),
    { restored });
}

// ═══════════════════════════════════════════════════════════════════════════
// Step B — score determinism + history preservation
// ═══════════════════════════════════════════════════════════════════════════
async function verifyScoreHistory(
  label: string,
  table: string,
  historyTable: string,
  selectCols: string,
  scoreCol: string,
  matchCols: Record<string, string>,
  recompute: () => Promise<void>,
) {
  console.log(`\n[B] ${label}`);

  const { data: before } = await supabase.from(table).select(selectCols).match(matchCols).maybeSingle();
  if (!before) { check(`${label}: existing row found`, false, matchCols); return; }

  const scoreBefore = (before as any)[scoreCol];
  const inputsSnapshotBefore = (before as any).inputs_snapshot ?? null;

  await recompute();

  const { data: after } = await supabase.from(table).select(selectCols).match(matchCols).maybeSingle();
  check(`${label}: recompute is deterministic (same score from same inputs)`,
    Number(after ? (after as any)[scoreCol] : NaN) === Number(scoreBefore),
    { scoreBefore, scoreAfter: after ? (after as any)[scoreCol] : null });

  check(`${label}: inputs_snapshot populated`, inputsSnapshotBefore !== null || (after as any)?.inputs_snapshot != null);

  const { data: historyRow } = await supabase
    .from(historyTable)
    .select(`${scoreCol}, history_recorded_at, change_reason, changed_by_job`)
    .match(matchCols)
    .order("history_recorded_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  check(`${label}: pre-recompute state preserved in ${historyTable}`,
    historyRow != null && Number((historyRow as any)[scoreCol]) === Number(scoreBefore),
    { historyRow, expected: scoreBefore });
}

async function main() {
  console.log("CHiUBA — Intelligence History & Reproducibility Proof");
  console.log("========================================================");

  await verifyRuleVersioning();

  // Real test user with existing intelligence data (found live before running this script).
  const userId = "15583e0a-8f2f-488d-8eb0-d3f6f8c7c88a";

  await verifyScoreHistory(
    "behavioral_metrics (30_day, combined)", "behavioral_metrics", "behavioral_metrics_history",
    "*", "decayed_behavior_score",
    { user_id: userId, window_type: "30_day", product_context: "combined" },
    () => triggerMetrics(userId, "group_savings"),
  );

  await verifyScoreHistory(
    "capacity_metrics (30_day)", "capacity_metrics", "capacity_metrics_history",
    "*", "capacity_score",
    { user_id: userId, window_type: "30_day" },
    () => triggerCapacity(userId),
  );

  await verifyScoreHistory(
    "trust_engine (30_day)", "trust_engine", "trust_engine_history",
    "*", "chiuba_trust_score",
    { user_id: userId, window_type: "30_day" },
    () => triggerTrust(userId),
  );

  await verifyScoreHistory(
    "group_behavior_metrics (30_day)", "group_behavior_metrics", "group_behavior_metrics_history",
    "*", "group_behavior_score",
    { user_id: userId, window_type: "30_day" },
    () => triggerGroupBehavior(userId),
  );

  console.log("\n========================================================");
  if (failures === 0) {
    console.log("ALL CHECKS PASSED — history and versioning are reproducible.");
    process.exit(0);
  } else {
    console.log(`${failures} CHECK(S) FAILED — see above.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
