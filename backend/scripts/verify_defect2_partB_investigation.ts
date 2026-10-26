import "../tests/guard/assertScriptTarget";
/**
 * Defect 2 Part B investigation — read-only reasoning + a real concurrency
 * test against the live dev DB. Does NOT modify trust.ts or any other
 * production code. Calls the real, unmodified triggerTrust().
 *
 * Test A (deterministic): fires several real concurrent triggerTrust() calls
 * for an EXISTING user (identical inputs across calls) and proves the
 * mechanical fact in question — multiple independent computations can each
 * complete and write, with the DB only ever retaining the state of whichever
 * one committed last, with no conflict error and no merge. Distinguished via
 * each call's own computed_at timestamp (always unique per call, even with
 * identical OTHER inputs), captured immediately as each promise resolves.
 *
 * Test B (empirical/probabilistic, run across many trials): fires two
 * concurrent triggerTrust() calls for an existing user while inserting a
 * real new group_emergency_fund_debts row for that user in between the two
 * calls being started. If the call that would have SEEN the new debt event
 * finishes and writes BEFORE the call that did NOT see it, the surviving row
 * silently omits real evidence that existed before the computation
 * "completed". This can't be perfectly timed from outside an unmodified
 * function (real network I/O, not fully controllable), so results are
 * reported as an honest empirical frequency across N trials, not a single
 * deterministic proof.
 *
 * Run: npx ts-node --transpile-only scripts/verify_defect2_partB_investigation.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";
import { createTestUser } from "../tests/helpers/testUser";
import { triggerTrust } from "../src/lib/trust";

async function getTrustRow(userId: string) {
  const { data } = await supabase
    .from("trust_engine")
    .select("computed_at, chiuba_trust_score, ef_debt_penalty_total, ef_debt_penalty_events_applied, updated_at")
    .eq("user_id", userId)
    .eq("window_type", "30_day")
    .maybeSingle();
  return data;
}

async function setRecoveryMode(userId: string, inRecovery: boolean) {
  // trust.ts reads in_recovery_mode/recovery_cap fresh from the EXISTING
  // trust_engine row as part of `prevRow` (lines 275-286) on every call.
  // Mutating it directly on the existing row is a minimal, real, single-table
  // way to make two concurrent calls observe genuinely different prevRow
  // state -- no complex FK fixture required (unlike group_emergency_fund_debts).
  const { error } = await supabase
    .from("trust_engine")
    .update({ in_recovery_mode: inRecovery, recovery_cap: inRecovery ? 0.05 : 1.0 })
    .eq("user_id", userId)
    .eq("window_type", "30_day");
  return error;
}

async function testA_deterministicOverwrite() {
  console.log("=== Test A: concurrent calls for an EXISTING user, identical inputs ===\n");
  const user = await createTestUser(`zz-defect2b-a-${Date.now()}`, { withPhone: true });

  // Seed an existing row first (sequential, establishes baseline).
  await triggerTrust(user.userId);
  const baseline = await getTrustRow(user.userId);
  console.log(`Baseline computed_at: ${baseline?.computed_at}\n`);

  const N = 5;
  const callStartedAt: number[] = [];
  const callFinishedAt: number[] = [];
  const rowRightAfterEachCall: (Awaited<ReturnType<typeof getTrustRow>>)[] = [];

  const calls = Array.from({ length: N }, (_, i) =>
    (async () => {
      callStartedAt[i] = Date.now();
      await triggerTrust(user.userId);
      callFinishedAt[i] = Date.now();
      rowRightAfterEachCall[i] = await getTrustRow(user.userId);
    })()
  );

  const settled = await Promise.allSettled(calls);
  const anyRejected = settled.some(r => r.status === "rejected");
  console.log(`All ${N} concurrent calls threw an error: ${anyRejected ? "YES — unexpected" : "no — all resolved cleanly"}`);
  if (anyRejected) {
    settled.forEach((r, i) => { if (r.status === "rejected") console.log(`  call[${i}] rejected: ${(r as PromiseRejectedResult).reason}`); });
  }

  const finalRow = await getTrustRow(user.userId);
  const { count: finalRowCount } = await supabase.from("trust_engine").select("id", { count: "exact", head: true }).eq("user_id", user.userId).eq("window_type", "30_day");

  console.log(`\nExactly one row survives: ${finalRowCount === 1 ? "YES" : `NO — ${finalRowCount} rows`}`);
  console.log(`Final computed_at: ${finalRow?.computed_at}`);
  console.log(`\nEach call's own post-resolve read of computed_at (proves which call's write was the one that happened to be current at the moment THAT call resolved):`);
  for (let i = 0; i < N; i++) {
    console.log(`  call[${i}] started=${callStartedAt[i]} finished=${callFinishedAt[i]} (${callFinishedAt[i]-callStartedAt[i]}ms) -> row read immediately after: computed_at=${rowRightAfterEachCall[i]?.computed_at}`);
  }

  const distinctComputedAtSeen = new Set(rowRightAfterEachCall.map(r => r?.computed_at)).size;
  console.log(`\nDistinct computed_at values observed across the ${N} post-resolve reads: ${distinctComputedAtSeen}`);
  console.log(distinctComputedAtSeen > 1
    ? "-> CONFIRMS: different calls observed DIFFERENT persisted states at different points -- i.e. writes were genuinely interleaved, each one's own computation was NOT the only thing ever written, later calls' writes supersede earlier ones with no merge or conflict detection."
    : "-> All calls happened to observe the same final state at their respective resolve times (consistent with the risk, but this particular run didn't produce directly-observable interleaving evidence).");
}

async function testB_realDivergence(trials: number) {
  console.log(`\n\n=== Test B: ${trials} trials — real state-mutation divergence during concurrent calls ===\n`);
  console.log("Scenario: an operational correction (flipping in_recovery_mode on the EXISTING row) happens");
  console.log("WHILE a concurrent triggerTrust() call that read the OLD state is still in flight. trust.ts");
  console.log("only ever passes prevRow.in_recovery_mode through unchanged (it doesn't decide recovery-mode");
  console.log("transitions itself), so this isolates the pure overwrite mechanics.\n");

  let survivedCount = 0;
  let lostCount = 0;
  let inconclusive = 0;

  for (let t = 0; t < trials; t++) {
    const user = await createTestUser(`zz-defect2b-b-${t}-${Date.now()}`, { withPhone: true });
    await triggerTrust(user.userId); // seed baseline, existing row, in_recovery_mode=false by default

    // Fire call1 (reads in_recovery_mode=false, still in flight), immediately
    // flip the flag to true on the existing row, then fire call2 (likely,
    // but not guaranteed by real network timing, to read true).
    const call1 = triggerTrust(user.userId);
    const mutateErr = await setRecoveryMode(user.userId, true);
    const call2 = triggerTrust(user.userId);
    await Promise.allSettled([call1, call2]);

    if (mutateErr) { inconclusive++; console.log(`  trial ${t}: mutation failed (${mutateErr.message}), skipping`); continue; }

    const after = await getTrustRow(user.userId);
    const { data: fullAfter } = await supabase.from("trust_engine").select("in_recovery_mode").eq("user_id", user.userId).eq("window_type", "30_day").maybeSingle();

    if (fullAfter?.in_recovery_mode === true) {
      survivedCount++;
    } else {
      lostCount++;
      console.log(`  trial ${t}: LOST -- in_recovery_mode was set to true mid-flight but final state shows ${fullAfter?.in_recovery_mode} (a concurrently-in-flight call that read the OLD value committed afterward and reverted it, with no error)`);
    }
  }

  console.log(`\nResults across ${trials} trials:`);
  console.log(`  Mutation correctly survived: ${survivedCount}`);
  console.log(`  Mutation silently reverted (lost update, confirmed): ${lostCount}`);
  console.log(`  Inconclusive (setup error): ${inconclusive}`);
}

async function main() {
  await testA_deterministicOverwrite();
  await testB_realDivergence(15);
  console.log("\n=== Investigation complete. No production code was modified. ===");
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
