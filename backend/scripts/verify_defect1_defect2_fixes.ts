import "../tests/guard/assertScriptTarget";
/**
 * Targeted verification of the two Group 1 fixes, against the real dev
 * Supabase instance. Not a re-run of the full Group 1 suite (that's separate,
 * after this passes) — this isolates exactly the two defects and nothing else.
 *
 * Defect 1 (signals.ts): sender + recipient signals for the same transfer no
 * longer collide on idempotency_key.
 * Defect 2 Part A (trust.ts): concurrent first-time triggerTrust() calls for
 * the same brand-new user no longer race-fail; exactly one row results.
 *
 * Run: npx ts-node --transpile-only scripts/verify_defect1_defect2_fixes.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { createTestUser } from "../tests/helpers/testUser";
import { emitSignal, RULES } from "../src/lib/signals";
import { emitEvent } from "../src/lib/events";
import { triggerTrust } from "../src/lib/trust";

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function testDefect1() {
  console.log("--- Defect 1: sender + recipient signals, same transaction, same rule ---");
  const userA = await createTestUser(`zz-defect1-a-${Date.now()}`, { withPhone: true });
  const userB = await createTestUser(`zz-defect1-b-${Date.now()}`, { withPhone: true });
  const transactionId = uuidv4();

  // events.transaction_id has a real FK to transactions -- need a real row first.
  await supabase.from("transactions").insert({
    id: transactionId, reference: `ZZ-DEFECT1-${Date.now()}`, transaction_type: "transfer", status: "success",
    total_amount: 1000, currency: "NGN", initiated_by: userA.userId,
    metadata: { test: "defect1-verification" },
  });

  const [sentEvent, receivedEvent] = await Promise.all([
    emitEvent({ eventType: "transfer_completed", aggregateId: userA.userId, aggregateType: "user", payload: { transactionId, type: "sent" }, transactionId, initiatedBy: userA.userId, destinationId: userB.userId, source: "wallet" }),
    emitEvent({ eventType: "transfer_completed", aggregateId: userB.userId, aggregateType: "user", payload: { transactionId, type: "received" }, transactionId, initiatedBy: userA.userId, destinationId: userB.userId, source: "wallet" }),
  ]);

  // Same transactionId + same ruleId, different users — exactly wallet.ts's real pattern.
  await emitSignal({ userId: userA.userId, eventId: sentEvent.id, eventType: "transfer_completed", ruleId: RULES.TRANSFER_COMPLETED, signalCore: "engagement", rawSignal: 0.3, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId });
  await emitSignal({ userId: userB.userId, eventId: receivedEvent.id, eventType: "transfer_completed", ruleId: RULES.TRANSFER_COMPLETED, signalCore: "stability", rawSignal: 0.2, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId });

  const { data: sigA } = await supabase.from("behavioral_signals").select("*").eq("user_id", userA.userId).eq("event_id", sentEvent.id).maybeSingle();
  const { data: sigB } = await supabase.from("behavioral_signals").select("*").eq("user_id", userB.userId).eq("event_id", receivedEvent.id).maybeSingle();

  check("sender's signal row exists", !!sigA, sigA);
  check("recipient's signal row exists (previously silently dropped)", !!sigB, sigB);
  check("both signals share the same transaction_id", sigA && sigB && (sigA as any).idempotency_key?.startsWith(transactionId) && (sigB as any).idempotency_key?.startsWith(transactionId), { a: (sigA as any)?.idempotency_key, b: (sigB as any)?.idempotency_key });
  check("the two idempotency keys are DIFFERENT (per-user scoped)", (sigA as any)?.idempotency_key !== (sigB as any)?.idempotency_key, { a: (sigA as any)?.idempotency_key, b: (sigB as any)?.idempotency_key });

  // Re-emit the SAME user's SAME event again (simulating a redundant delivery from another path) -- must still collide/dedupe correctly.
  await emitSignal({ userId: userA.userId, eventId: sentEvent.id, eventType: "transfer_completed", ruleId: RULES.TRANSFER_COMPLETED, signalCore: "engagement", rawSignal: 0.3, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId });
  const { count: sigACountAfterRedelivery } = await supabase.from("behavioral_signals").select("id", { count: "exact", head: true }).eq("user_id", userA.userId).eq("event_id", sentEvent.id);
  check("re-delivering the SAME user's SAME event still dedupes to exactly 1 row (original protection preserved)", sigACountAfterRedelivery === 1, sigACountAfterRedelivery);
}

async function testDefect2() {
  console.log("\n--- Defect 2 Part A: concurrent first-time triggerTrust() for the same brand-new user ---");
  const user = await createTestUser(`zz-defect2-${Date.now()}`, { withPhone: true });

  // Fire two concurrent first-ever trust computations for the same user --
  // exactly the race the original select-then-branch couldn't survive.
  const results = await Promise.allSettled([
    triggerTrust(user.userId),
    triggerTrust(user.userId),
  ]);

  const anyRejected = results.some(r => r.status === "rejected");
  check("neither concurrent call threw", !anyRejected, results.map(r => r.status === "rejected" ? r.reason : "ok"));

  const { data: rows, count } = await supabase.from("trust_engine").select("*", { count: "exact" }).eq("user_id", user.userId).eq("window_type", "30_day");
  check("exactly one trust_engine row exists for this user (no duplicate, no missing row)", count === 1, { count, rows });

  // A third, sequential call (simulating the next trigger / nightly batch) must still work cleanly post-fix.
  await triggerTrust(user.userId);
  const { count: countAfterThird } = await supabase.from("trust_engine").select("id", { count: "exact", head: true }).eq("user_id", user.userId).eq("window_type", "30_day");
  check("a subsequent sequential call still results in exactly one row (update path unaffected)", countAfterThird === 1, countAfterThird);
}

async function main() {
  console.log("=== Verifying Defect 1 + Defect 2 Part A fixes (real dev Supabase) ===\n");
  await testDefect1();
  await testDefect2();
  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
