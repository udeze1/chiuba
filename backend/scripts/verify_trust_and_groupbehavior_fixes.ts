import "../tests/guard/assertScriptTarget";
/**
 * Verifies both fixes against the real dev DB:
 *   1. Trust's residual Part A gap (trust_engine_idempotency_key_key dropped)
 *   2. group_behavior_metrics' confirmed select-then-branch race (now an
 *      atomic upsert, backed by a real (user_id, window_type) constraint)
 *
 * Reuses the exact method that originally caught both bugs: real concurrent
 * calls to the real, unmodified-except-for-the-fix functions, against real
 * Supabase data.
 *
 * Run: npx ts-node --transpile-only scripts/verify_trust_and_groupbehavior_fixes.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";
import { createTestUser } from "../tests/helpers/testUser";
import { triggerTrust } from "../src/lib/trust";
import { triggerGroupBehavior } from "../src/lib/groupBehavior";

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function testTrustResidualGap(trials: number) {
  console.log(`=== Trust: ${trials} trials of concurrent first-time triggerTrust() (the residual-gap scenario) ===\n`);
  let anyError = false;
  for (let t = 0; t < trials; t++) {
    const user = await createTestUser(`zz-trustfix-${t}-${Date.now()}`, { withPhone: true });
    const results = await Promise.allSettled([triggerTrust(user.userId), triggerTrust(user.userId)]);
    const rejected = results.filter(r => r.status === "rejected");
    if (rejected.length > 0) {
      anyError = true;
      console.log(`  trial ${t}: a call threw -- ${(rejected[0] as PromiseRejectedResult).reason}`);
    }
    const { count } = await supabase.from("trust_engine").select("id", { count: "exact", head: true }).eq("user_id", user.userId).eq("window_type", "30_day");
    if (count !== 1) {
      anyError = true;
      console.log(`  trial ${t}: expected exactly 1 row, found ${count}`);
    }
  }
  check(`all ${trials} trials: no thrown errors, exactly one row each`, !anyError);
}

async function testGroupBehaviorFix(trials: number) {
  console.log(`\n=== Group Behavior: ${trials} trials of concurrent triggerGroupBehavior() for the same user ===\n`);
  let anyCollisionLogged = false;
  const originalConsoleError = console.error;
  const capturedErrors: string[] = [];
  console.error = (...args: unknown[]) => {
    capturedErrors.push(args.map(a => typeof a === "string" ? a : JSON.stringify(a)).join(" "));
    originalConsoleError(...args);
  };

  let anyThrown = false;
  let rowCountMismatch = false;

  for (let t = 0; t < trials; t++) {
    const user = await createTestUser(`zz-gbmfix-${t}-${Date.now()}`, { withPhone: true });
    const results = await Promise.allSettled([triggerGroupBehavior(user.userId), triggerGroupBehavior(user.userId)]);
    const rejected = results.filter(r => r.status === "rejected");
    if (rejected.length > 0) { anyThrown = true; console.log(`  trial ${t}: a call threw -- ${(rejected[0] as PromiseRejectedResult).reason}`); }

    for (const windowType of ["30_day", "lifetime"]) {
      const { count } = await (supabase as any).from("group_behavior_metrics").select("id", { count: "exact", head: true }).eq("user_id", user.userId).eq("window_type", windowType);
      if (count !== null && count > 1) { rowCountMismatch = true; console.log(`  trial ${t}: window=${windowType} has ${count} rows, expected <= 1`); }
    }
  }

  console.error = originalConsoleError;
  anyCollisionLogged = capturedErrors.some(e => e.includes("group_behavior_metrics") && (e.includes("insert failed") || e.includes("upsert failed") || e.includes("duplicate key")));
  if (anyCollisionLogged) {
    console.log("  Captured error log(s) mentioning group_behavior_metrics failure:");
    capturedErrors.filter(e => e.includes("group_behavior_metrics")).forEach(e => console.log(`    ${e}`));
  }

  check(`all ${trials} trials: no thrown errors`, !anyThrown);
  check(`all ${trials} trials: no duplicate rows per window_type`, !rowCountMismatch);
  check(`no "insert failed" / "upsert failed" / "duplicate key" errors logged for group_behavior_metrics (previously fired on 100% of trials)`, !anyCollisionLogged);
}

async function main() {
  await testTrustResidualGap(10);
  await testGroupBehaviorFix(10);
  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
