import "../tests/guard/assertScriptTarget";
/**
 * Behavioral Metrics (metrics.ts) concurrency investigation — read-only,
 * no production code modified yet. Mirrors the exact method used for
 * trust.ts's Part A/B investigation.
 *
 * Confirmed from source before writing this test:
 *   - computeAndUpsert() (metrics.ts:113-445) does a select-then-branch on
 *     (user_id, product_context, window_type), then update-by-id or insert.
 *   - idempotency_key = `${userId}:${productContext}:${windowType}:none:${dateOnly}`
 *     -- day-granular, same shape trust_engine had before its fix.
 *   - Unlike trust.ts, neither branch even checks/logs the {error} result --
 *     a collision would be completely silent, not just logged-and-dropped.
 *   - triggerMetrics(userId, productType) fires computeForContext for both
 *     [productType, "combined"] in parallel (Promise.all) -- "combined" is
 *     always included regardless of which productType triggered it, so two
 *     DIFFERENT real actions (e.g. a contribution AND a transfer, or two
 *     contributions to two different groups) close together both race on
 *     the SAME (user_id, "combined", windowType) rows.
 *
 * Run: npx ts-node --transpile-only scripts/verify_metrics_concurrency_investigation.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { createTestUser } from "../tests/helpers/testUser";
import { emitSignal, RULES } from "../src/lib/signals";
import { emitEvent } from "../src/lib/events";
import { triggerMetrics } from "../src/lib/metrics";

async function seedRealSignal(userId: string, n: number) {
  const transactionId = uuidv4();
  await supabase.from("transactions").insert({
    id: transactionId, reference: `ZZ-METRICS-${Date.now()}-${n}`, transaction_type: "transfer", status: "success",
    total_amount: 100, currency: "NGN", initiated_by: userId, metadata: { test: "metrics-concurrency" },
  });
  const ev = await emitEvent({ eventType: "transfer_completed", aggregateId: userId, aggregateType: "user", payload: { n }, transactionId, initiatedBy: userId, source: "wallet" });
  await emitSignal({ userId, eventId: ev.id, eventType: "transfer_completed", ruleId: RULES.TRANSFER_COMPLETED, signalCore: "engagement", rawSignal: 0.3, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId });
}

async function countRows(userId: string) {
  const { count } = await supabase.from("behavioral_metrics").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("product_context", "combined").eq("window_type", "30_day");
  return count ?? 0;
}

async function main() {
  console.log("=== Test 1: concurrent triggerMetrics() for a BRAND-NEW user (first-ever insert race) ===\n");
  const user1 = await createTestUser(`zz-metrics-a-${Date.now()}`, { withPhone: true });
  // Need >=1 real signal for computeForContext to do anything at all.
  await seedRealSignal(user1.userId, 0);

  const results = await Promise.allSettled([
    triggerMetrics(user1.userId, "daily_utilities"),
    triggerMetrics(user1.userId, "daily_utilities"),
  ]);
  const anyRejected = results.some(r => r.status === "rejected");
  console.log(`Either concurrent call threw: ${anyRejected ? "YES" : "no"}`);
  results.forEach((r, i) => { if (r.status === "rejected") console.log(`  call[${i}] rejected: ${(r as PromiseRejectedResult).reason}`); });

  const rowCount1 = await countRows(user1.userId);
  console.log(`Rows for (user, "combined", "30_day") after concurrent first-time calls: ${rowCount1} (expect exactly 1)`);

  console.log("\n=== Test 2: concurrent triggerMetrics() for an EXISTING user, two DIFFERENT product types (realistic: two different real actions close together) ===\n");
  const user2 = await createTestUser(`zz-metrics-b-${Date.now()}`, { withPhone: true });
  await seedRealSignal(user2.userId, 0);
  await triggerMetrics(user2.userId, "daily_utilities"); // seed an existing row first
  const rowCountBaseline = await countRows(user2.userId);
  console.log(`Baseline row count: ${rowCountBaseline}`);

  await seedRealSignal(user2.userId, 1);
  await seedRealSignal(user2.userId, 2);

  const results2 = await Promise.allSettled([
    triggerMetrics(user2.userId, "daily_utilities"),
    triggerMetrics(user2.userId, "group_savings"), // different productType, but BOTH touch "combined"
  ]);
  const anyRejected2 = results2.some(r => r.status === "rejected");
  console.log(`Either concurrent call threw: ${anyRejected2 ? "YES" : "no"}`);
  results2.forEach((r, i) => { if (r.status === "rejected") console.log(`  call[${i}] rejected: ${(r as PromiseRejectedResult).reason}`); });

  const rowCount2 = await countRows(user2.userId);
  const { data: finalRow } = await supabase.from("behavioral_metrics").select("signals_processed, updated_at").eq("user_id", user2.userId).eq("product_context", "combined").eq("window_type", "30_day").maybeSingle();
  console.log(`Rows for (user, "combined", "30_day") after concurrent calls: ${rowCount2} (expect exactly 1)`);
  console.log(`Final row: signals_processed=${finalRow?.signals_processed} (3 real signals were emitted total -- correct value is 3), updated_at=${finalRow?.updated_at}`);

  console.log("\n=== Test 3: genuine divergence, 12 trials -- a new signal lands BETWEEN two concurrent triggerMetrics() calls ===\n");
  let correct = 0, lost = 0;
  for (let t = 0; t < 12; t++) {
    const user3 = await createTestUser(`zz-metrics-c-${t}-${Date.now()}`, { withPhone: true });
    await seedRealSignal(user3.userId, 0);
    await triggerMetrics(user3.userId, "daily_utilities"); // baseline row, signals_processed should be 1

    const call1 = triggerMetrics(user3.userId, "daily_utilities"); // may read only 1 signal
    await seedRealSignal(user3.userId, 1); // genuinely new evidence lands mid-flight
    const call2 = triggerMetrics(user3.userId, "daily_utilities"); // should read 2 signals
    await Promise.allSettled([call1, call2]);

    const final3 = await supabase.from("behavioral_metrics").select("signals_processed").eq("user_id", user3.userId).eq("product_context", "combined").eq("window_type", "30_day").maybeSingle();
    if (final3.data?.signals_processed === 2) { correct++; }
    else { lost++; console.log(`  trial ${t}: LOST -- final signals_processed=${final3.data?.signals_processed}, expected 2`); }
  }
  console.log(`\nResults across 12 trials: correctly reflects both signals=${correct}, lost update=${lost}`);

  console.log("\n=== Investigation complete. No production code was modified. ===");
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
