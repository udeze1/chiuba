import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Contribution Platform Fee + Duplicate-Contribution Protection,
 * live end-to-end verification.
 *
 * Exercises the real HTTP route (POST /groups/contribute) against a running
 * backend + the real dev DB, same convention as verify_layer17_support.ts —
 * no supertest anywhere in this repo, real Supabase-auth users, real tokens.
 *
 * Verifies (explicit user requirements from the payments-hardening pass):
 *   1. Contribution amount stored/split is UNCHANGED — the fee never touches it.
 *   2. Emergency Fund math is UNCHANGED (still exactly 3% of the contribution).
 *   3. Pool math is UNCHANGED (still exactly 97% of the contribution).
 *   4. Platform fee is charged as a SEPARATE fee-type transaction/ledger entry.
 *   5. Total wallet debit = contribution + fee.
 *   6. A second contribution for the same cycle is rejected (409), not
 *      silently converted into an advance payment, and moves no money.
 *   7. Two truly simultaneous contribution requests for the same cycle:
 *      exactly one succeeds, the other is rejected — no double-spend.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_contribution_fee_and_duplicate_protection.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";
import { creditAccount } from "../src/lib/ledger";
import { insertIdempotentTransaction } from "../src/lib/idempotency";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount } from "../src/lib/groupAccounts";
import { v4 as uuidv4 } from "uuid";

const API = "http://localhost:3000";
const CONTRIBUTION_AMOUNT = 5000;
const EXPECTED_FEE = 100; // seeded by 20260906b_contribution_platform_fee_rule.sql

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

async function createSignedInUser(emailPrefix: string) {
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const email = `${emailPrefix}-${unique}@chiuba-fee-verify.test`;
  const phone = `+2348${unique.slice(-9).padStart(9, "0")}`;
  const password = `Verify!${unique}`;
  const { data: created, error } = await supabase.auth.admin.createUser({
    email, phone, password, email_confirm: true, phone_confirm: true,
  });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);

  const userId = created.user.id;
  const accountNumber = unique.slice(-10).padStart(10, "0");
  const referralCode = `ZZF-${unique.slice(-6)}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: phone, p_email: email, p_full_name: `ZZ_TEST_FEE_VERIFY (${emailPrefix})`,
    p_account_number: accountNumber, p_referral_code: referralCode,
  });
  if (rpcError) throw new Error(`onboarding failed: ${rpcError.message}`);

  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);

  return { userId, token: signIn.session.access_token };
}

async function api(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function setupGroup(memberUserId: string): Promise<{ groupId: string; groupName: string }> {
  const groupName = `ZZ_TEST_FEE_VERIFY_GROUP_${Date.now()}`;
  const { data: group, error } = await supabase
    .from("groups")
    .insert({
      name: groupName, created_by: memberUserId, contribution_amount: CONTRIBUTION_AMOUNT,
      contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
      status: "active", current_cycle: 1, current_member_count: 1,
    })
    .select("id, name")
    .single();
  if (error || !group) throw new Error(`group create failed: ${error?.message}`);

  const { error: accountsError } = await supabase.from("accounts").insert([
    { owner_id: group.id, owner_type: "group", account_type: "group_pool", account_number: `8${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
    { owner_id: group.id, owner_type: "group", account_type: "group_emergency_fund", account_number: `9${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
  ]);
  if (accountsError) throw new Error(`group accounts failed: ${accountsError.message}`);

  const { error: memberError } = await supabase.from("group_members").insert({
    group_id: group.id, user_id: memberUserId, role: "leader", status: "active",
  });
  if (memberError) throw new Error(`group member failed: ${memberError.message}`);

  // A real cycle schedule row (past enough that timing classification is
  // "on time", not testing that concern here) — needed for the
  // duplicate-protection claim to have a real group_cycle_contributions row
  // to work against, same as the real activation flow produces.
  const { error: cycleError } = await supabase.from("group_cycles").insert({
    group_id: group.id, cycle_number: 1,
    due_date: new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString(),
    grace_ends_at: new Date(Date.now() + 6 * 24 * 3600 * 1000).toISOString(),
    payout_recipient_user_id: memberUserId, payout_position: 1, status: "collecting",
  });
  if (cycleError) throw new Error(`group_cycles failed: ${cycleError.message}`);

  const { error: contribRowError } = await supabase.from("group_cycle_contributions").insert({
    group_id: group.id, cycle_number: 1,
    member_id: (await supabase.from("group_members").select("id").eq("group_id", group.id).eq("user_id", memberUserId).single()).data!.id,
    user_id: memberUserId, status: "pending",
  });
  if (contribRowError) throw new Error(`group_cycle_contributions failed: ${contribRowError.message}`);

  return { groupId: group.id, groupName: group.name };
}

async function fundWallet(userId: string, amount: number) {
  const account = await getUserAccount(userId);
  if (!account) throw new Error("test user has no wallet account");
  const txId = uuidv4();
  await insertIdempotentTransaction({
    id: txId, reference: `REF-${Date.now()}-FUND`, transaction_type: "deposit",
    status: "success", total_amount: amount, currency: "NGN", initiated_by: userId, metadata: {},
  });
  await creditAccount({ accountId: account.id, transactionId: txId, amount, description: "ZZ test wallet funding" });
}

async function main() {
  console.log("\n=== CHiUBA — Contribution Fee + Duplicate Protection Verification ===\n");

  // ── Scenario A: fee integration, math correctness ──────────────────────────
  console.log("[A] Platform fee integration — math correctness");
  const userA = await createSignedInUser("fee-a");
  await fundWallet(userA.userId, 20_000);
  const { groupId: groupA, groupName: groupNameA } = await setupGroup(userA.userId);

  const walletBefore = (await getUserAccount(userA.userId))!.balance;
  const poolBefore = (await getGroupPoolAccount(groupA))!.balance;
  const efBefore = (await getGroupEmergencyFundAccount(groupA))!.balance;

  const feePreview = await api(userA.token, "GET", `/groups/contribution-fee?amount=${CONTRIBUTION_AMOUNT}`);
  check("GET /groups/contribution-fee returns the seeded ₦100 flat fee", feePreview.status === 200 && feePreview.data?.feeAmount === EXPECTED_FEE, feePreview.data);

  const contribRes = await api(userA.token, "POST", "/groups/contribute", { groupId: groupA, amount: CONTRIBUTION_AMOUNT, idempotencyKey: `verify-fee-a-${Date.now()}` });
  check("POST /groups/contribute succeeds (201)", contribRes.status === 201, contribRes.data);
  check("Response reports platformFee = 100", contribRes.data?.platformFee === EXPECTED_FEE, contribRes.data);
  check("Response reports totalCharged = amount + fee", contribRes.data?.totalCharged === CONTRIBUTION_AMOUNT + EXPECTED_FEE, contribRes.data);

  const walletAfter = (await getUserAccount(userA.userId))!.balance;
  const poolAfter = (await getGroupPoolAccount(groupA))!.balance;
  const efAfter = (await getGroupEmergencyFundAccount(groupA))!.balance;

  const expectedEf = Math.round(CONTRIBUTION_AMOUNT * 0.03);
  const expectedPool = CONTRIBUTION_AMOUNT - expectedEf;

  check("Wallet debited by EXACTLY amount + fee (contribution amount itself untouched)", walletAfter === walletBefore - CONTRIBUTION_AMOUNT - EXPECTED_FEE, { walletBefore, walletAfter, diff: walletBefore - walletAfter });
  check("Pool credited by EXACTLY 97% of the contribution — unchanged math", poolAfter === poolBefore + expectedPool, { poolBefore, poolAfter, expectedPool });
  check("Emergency Fund credited by EXACTLY 3% of the contribution — unchanged math", efAfter === efBefore + expectedEf, { efBefore, efAfter, expectedEf });
  check("Pool + EF credit sums to the FULL contribution amount (no fee leakage into the split)", (poolAfter - poolBefore) + (efAfter - efBefore) === CONTRIBUTION_AMOUNT, { poolDelta: poolAfter - poolBefore, efDelta: efAfter - efBefore });

  const { data: feeTx } = await supabase.from("transactions").select("*").eq("transaction_type", "fee").eq("initiated_by", userA.userId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  check("A separate 'fee' transaction exists for exactly ₦100", feeTx?.total_amount === EXPECTED_FEE && feeTx?.status === "success", feeTx);
  check("Fee transaction metadata references the original contribution + group", feeTx?.metadata?.originalTransactionId === contribRes.data?.transactionId && feeTx?.metadata?.group_id === groupA, feeTx?.metadata);

  const { data: feeLedgerEntries } = await supabase.from("ledger_entries").select("*").eq("transaction_id", feeTx?.id);
  check("Fee posted as a real ledger entry (debit)", (feeLedgerEntries?.length ?? 0) >= 1 && feeLedgerEntries![0].entry_type === "debit" && feeLedgerEntries![0].amount === EXPECTED_FEE, feeLedgerEntries);

  void groupNameA;

  // ── Scenario B: duplicate rejection (sequential) ───────────────────────────
  console.log("\n[B] Duplicate contribution — sequential rejection, no advance payment");
  const dupRes = await api(userA.token, "POST", "/groups/contribute", { groupId: groupA, amount: CONTRIBUTION_AMOUNT, idempotencyKey: `verify-fee-a-dup-${Date.now()}` });
  check("Second contribution for the same cycle is REJECTED (409)", dupRes.status === 409, dupRes.data);
  check("Rejection message is friendly, not a generic 500", typeof dupRes.data?.error === "string" && dupRes.data.error.length > 0, dupRes.data);

  const walletAfterDup = (await getUserAccount(userA.userId))!.balance;
  const poolAfterDup = (await getGroupPoolAccount(groupA))!.balance;
  check("No money moved on the rejected duplicate (wallet unchanged)", walletAfterDup === walletAfter, { walletAfter, walletAfterDup });
  check("No money moved on the rejected duplicate (pool unchanged — NOT treated as an advance payment)", poolAfterDup === poolAfter, { poolAfter, poolAfterDup });

  // ── Scenario C: true concurrency — atomic claim ─────────────────────────────
  console.log("\n[C] Simultaneous duplicate requests — atomic database protection");
  const userC = await createSignedInUser("fee-c");
  await fundWallet(userC.userId, 20_000);
  const { groupId: groupC } = await setupGroup(userC.userId);

  const walletBeforeC = (await getUserAccount(userC.userId))!.balance;

  const [raceA, raceB] = await Promise.all([
    api(userC.token, "POST", "/groups/contribute", { groupId: groupC, amount: CONTRIBUTION_AMOUNT, idempotencyKey: `verify-race-a-${Date.now()}` }),
    api(userC.token, "POST", "/groups/contribute", { groupId: groupC, amount: CONTRIBUTION_AMOUNT, idempotencyKey: `verify-race-b-${Date.now()}` }),
  ]);

  const statuses = [raceA.status, raceB.status].sort();
  check("Of two simultaneous requests, exactly one succeeds (201) and one is rejected (409)", statuses[0] === 201 && statuses[1] === 409, { raceA: raceA.status, raceB: raceB.status });

  const walletAfterC = (await getUserAccount(userC.userId))!.balance;
  check("Wallet debited exactly ONCE (amount + fee), not twice, despite the race", walletAfterC === walletBeforeC - CONTRIBUTION_AMOUNT - EXPECTED_FEE, { walletBeforeC, walletAfterC, expectedDebit: CONTRIBUTION_AMOUNT + EXPECTED_FEE });

  const { data: successfulContribs } = await supabase.from("transactions").select("id, status").eq("transaction_type", "contribution").eq("initiated_by", userC.userId).eq("status", "success");
  check("Exactly one successful contribution transaction recorded for this cycle", successfulContribs?.length === 1, successfulContribs);

  // ── Summary ──────────────────────────────────────────────────────────────
  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => {
  console.error("Verification script crashed:", err);
  process.exit(1);
});
