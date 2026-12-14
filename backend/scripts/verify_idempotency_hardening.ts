import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Idempotency Hardening (Phase 3), live end-to-end verification.
 *
 * Same convention as verify_layer17_support.ts / verify_contribution_fee_and_
 * duplicate_protection.ts — real HTTP routes where the change lives in a
 * route, real lib-function calls where it lives in a lib, real Supabase, no
 * supertest, no mocking.
 *
 * Verifies:
 *   A. Referral reward — deterministic key stops a genuine concurrent
 *      double-credit (two simultaneous eligibility checks racing the same
 *      referral, the exact window the status filter alone can't close).
 *   B. Chargeback refund — same race, via the real HTTP resolve endpoint.
 *   C. Automatic payout — the same deterministic key passed to two
 *      concurrent executeGroupPayout() calls (simulating two overlapping
 *      scheduler runs) results in exactly one real payout.
 *   D. Rollout plumbing — a client that omits idempotencyKey still succeeds
 *      exactly as before, AND now gets a non-null, server-generated
 *      (`srv-`-prefixed) key stored against its transaction.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_idempotency_hardening.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { creditAccount } from "../src/lib/ledger";
import { insertIdempotentTransaction } from "../src/lib/idempotency";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount } from "../src/lib/groupAccounts";
import { creditReferralRewardIfEligible } from "../src/lib/referrals";
import { createReferralRewardPolicy, setReferralRewardPolicyActive, getActiveReferralRewardPolicy } from "../src/lib/referralRewardPolicy";
import { executeGroupPayout } from "../src/lib/payoutEngine";

const API = "http://localhost:3000";
const ORG_ID = process.env.CHIUBA_ORG_ID!;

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
  const email = `${emailPrefix}-${unique}@chiuba-idem-verify.test`;
  const phone = `+2349${unique.slice(-9).padStart(9, "0")}`;
  const password = `Verify!${unique}`;
  const { data: created, error } = await supabase.auth.admin.createUser({
    email, phone, password, email_confirm: true, phone_confirm: true,
  });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);

  const userId = created.user.id;
  const accountNumber = unique.slice(-10).padStart(10, "0");
  const referralCode = `ZZI-${unique.slice(-6)}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: phone, p_email: email, p_full_name: `ZZ_TEST_IDEM_VERIFY (${emailPrefix})`,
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
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  return { status: res.status, data };
}

async function fundWallet(userId: string, amount: number, txType: string = "deposit") {
  const account = await getUserAccount(userId);
  if (!account) throw new Error("test user has no wallet account");
  const txId = uuidv4();
  await insertIdempotentTransaction({
    id: txId, reference: `REF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, transaction_type: txType,
    status: "success", total_amount: amount, currency: "NGN", initiated_by: userId, metadata: {},
  });
  await creditAccount({ accountId: account.id, transactionId: txId, amount, description: "ZZ test funding" });
  return txId;
}

async function main() {
  console.log("\n=== CHiUBA — Idempotency Hardening Verification ===\n");

  // ── A. Referral reward — concurrent double-credit prevention ───────────────
  console.log("[A] Referral reward — deterministic key stops concurrent double-credit");
  const referrer = await createSignedInUser("idem-referrer");
  const referred = await createSignedInUser("idem-referred");

  // createReferralRewardPolicy() deactivates whatever policy is currently
  // active (real dev DB, not an isolated test DB) — capture it so it can be
  // restored after this scenario instead of leaving production config
  // silently altered by a verification run.
  const priorActivePolicy = await getActiveReferralRewardPolicy();

  const rewardAmount = 777; // distinctive, easy to spot a double-credit
  const policy = await createReferralRewardPolicy({
    name: `ZZ_TEST_IDEM_VERIFY_POLICY_${Date.now()}`,
    config: { triggerType: "first_contribution", rewardType: "fixed", rewardValue: rewardAmount },
    createdBy: referrer.userId,
  });
  check("test-scoped referral reward policy created and active", !!policy?.id, policy);

  const { error: referralInsertErr } = await supabase.from("referrals").insert({
    referrer_user_id: referrer.userId, referred_user_id: referred.userId, referred_phone: "+2340000000000", status: "joined",
  });
  check("referral row created with status 'joined'", !referralInsertErr, referralInsertErr);

  const referrerBalanceBefore = (await getUserAccount(referrer.userId))!.balance;

  // Two genuinely concurrent calls — the real race this key protects against.
  await Promise.all([
    creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 5000 }),
    creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 5000 }),
  ]);

  const referrerBalanceAfter = (await getUserAccount(referrer.userId))!.balance;
  check(
    "Referrer credited EXACTLY once despite two concurrent triggers",
    referrerBalanceAfter === referrerBalanceBefore + rewardAmount,
    { referrerBalanceBefore, referrerBalanceAfter, expected: referrerBalanceBefore + rewardAmount }
  );

  const { data: rewardTxs } = await supabase.from("transactions").select("id, total_amount").eq("transaction_type", "reward").eq("initiated_by", referrer.userId);
  check("Exactly one 'reward' transaction recorded", rewardTxs?.length === 1 && rewardTxs[0].total_amount === rewardAmount, rewardTxs);

  const { data: referralAfter } = await supabase.from("referrals").select("status, reward_amount").eq("referrer_user_id", referrer.userId).eq("referred_user_id", referred.userId).maybeSingle();
  check("Referral status correctly settled to 'rewarded' exactly once", referralAfter?.status === "rewarded" && referralAfter?.reward_amount === rewardAmount, referralAfter);

  // Restore whatever policy was active before this scenario ran.
  await setReferralRewardPolicyActive(policy.id, false);
  if (priorActivePolicy) await setReferralRewardPolicyActive(priorActivePolicy.id, true);
  console.log(`  [cleanup] restored referral reward policy to ${priorActivePolicy ? priorActivePolicy.id : "none active"}`);

  // ── B. Chargeback refund — concurrent double-credit prevention (real HTTP) ─
  console.log("\n[B] Chargeback refund — deterministic key stops concurrent double-credit");
  const victim = await createSignedInUser("idem-victim");
  const agent = await createSignedInUser("idem-agent");

  const { data: supportRole } = await supabase.from("admin_roles").select("id, permissions").eq("name", "support_admin").eq("org_id", ORG_ID).single();
  check("support_admin role found with resolve_chargebacks permission", !!supportRole?.permissions?.resolve_chargebacks, supportRole);
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: agent.userId, role_id: supportRole!.id, is_active: true });

  const disputedAmount = 3333;
  const disputedTxId = await fundWallet(victim.userId, disputedAmount, "deposit");
  // Victim's balance now includes this deposit — spend it back down to a
  // known baseline isn't necessary; we only assert the DELTA from the refund.
  const victimBalanceBeforeRefund = (await getUserAccount(victim.userId))!.balance;

  const ticketRes = await api(victim.token, "POST", "/support/tickets", { topic: "Transactions & Payments", issue: "Unauthorized charge", description: "Live idempotency verification ticket" });
  check("support ticket created", ticketRes.status === 201, ticketRes.data);
  const ticketId = ticketRes.data.ticketId;

  const openRes = await api(agent.token, "POST", "/support/admin/chargebacks", { transactionId: disputedTxId, ticketId, notes: "Idempotency verification" });
  check("chargeback opened", openRes.status === 201, openRes.data);
  const caseId = openRes.data.chargeback?.id;

  // Two genuinely concurrent resolve calls — the real race the deterministic
  // chargeback-refund key protects against (both pass the pre-commit status
  // check before either's UPDATE lands).
  const [resolveA, resolveB] = await Promise.all([
    api(agent.token, "PATCH", `/support/admin/chargebacks/${caseId}/resolve`, { resolution: "refunded", notes: "Concurrent resolve A" }),
    api(agent.token, "PATCH", `/support/admin/chargebacks/${caseId}/resolve`, { resolution: "refunded", notes: "Concurrent resolve B" }),
  ]);
  check("Both concurrent resolve calls return a response (route never crashes on the race)", resolveA.status < 500 && resolveB.status < 500, { a: resolveA.status, b: resolveB.status });

  const victimBalanceAfterRefund = (await getUserAccount(victim.userId))!.balance;
  check(
    "Victim refunded EXACTLY once despite two concurrent resolve calls",
    victimBalanceAfterRefund === victimBalanceBeforeRefund + disputedAmount,
    { victimBalanceBeforeRefund, victimBalanceAfterRefund, expected: victimBalanceBeforeRefund + disputedAmount }
  );

  const { data: refundTxs } = await supabase.from("transactions").select("id, total_amount").eq("transaction_type", "refund").eq("metadata->>chargebackCaseId", caseId);
  check("Exactly one 'refund' transaction recorded for this case", refundTxs?.length === 1 && refundTxs[0].total_amount === disputedAmount, refundTxs);

  // ── C. Automatic payout — deterministic key across simulated overlapping runs
  console.log("\n[C] Automatic payout — deterministic key stops a double-payout across overlapping runs");
  const payoutMember = await createSignedInUser("idem-payout");

  const groupName = `ZZ_TEST_IDEM_PAYOUT_GROUP_${Date.now()}`;
  const { data: group } = await supabase.from("groups").insert({
    name: groupName, created_by: payoutMember.userId, contribution_amount: 1000,
    contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
    status: "active", current_cycle: 1, current_member_count: 1,
  }).select("id").single();
  const groupId = group!.id;

  await supabase.from("accounts").insert([
    { owner_id: groupId, owner_type: "group", account_type: "group_pool", account_number: `8${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
    { owner_id: groupId, owner_type: "group", account_type: "group_emergency_fund", account_number: `9${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
  ]);
  await supabase.from("group_members").insert({ group_id: groupId, user_id: payoutMember.userId, role: "leader", status: "active" });

  const poolAccount = await getGroupPoolAccount(groupId);
  const netContribution = 970; // 1000 - 3% EF skim, matches the real split math
  const fundTxId = uuidv4();
  await insertIdempotentTransaction({ id: fundTxId, reference: `REF-${Date.now()}-POOLFUND`, transaction_type: "contribution", status: "success", total_amount: netContribution, currency: "NGN", initiated_by: payoutMember.userId, metadata: {} });
  await creditAccount({ accountId: poolAccount!.id, transactionId: fundTxId, amount: netContribution, description: "ZZ test pool funding" });

  const payoutIdempotencyKey = `verify-group-payout-${groupId}-cycle-1`;
  const memberWalletBefore = (await getUserAccount(payoutMember.userId))!.balance;

  // Two concurrent calls with the SAME deterministic key — exactly what two
  // overlapping runAutomaticGroupPayouts() executions would produce for the
  // same group+cycle.
  const [payoutA, payoutB] = await Promise.all([
    executeGroupPayout({ groupId, recipientUserId: payoutMember.userId, idempotencyKey: payoutIdempotencyKey, initiatedBy: null }),
    executeGroupPayout({ groupId, recipientUserId: payoutMember.userId, idempotencyKey: payoutIdempotencyKey, initiatedBy: null }),
  ]);
  const results = [payoutA, payoutB];
  const realSuccesses = results.filter(r => r.ok && !r.idempotentReplay);
  const replays = results.filter(r => r.ok && r.idempotentReplay);
  check("Of two concurrent payout calls with the same deterministic key, exactly one is a REAL execution and one is a replay", realSuccesses.length === 1 && replays.length === 1, results);

  const memberWalletAfter = (await getUserAccount(payoutMember.userId))!.balance;
  check("Member's wallet credited exactly ONCE, not twice, despite the overlapping-run simulation", memberWalletAfter === memberWalletBefore + netContribution, { memberWalletBefore, memberWalletAfter, expected: memberWalletBefore + netContribution });

  // ── D. Rollout plumbing — generate-if-missing, log, unchanged behavior ─────
  console.log("\n[D] Rollout plumbing — missing client key still succeeds, gets a server-generated key");
  const noKeyUser = await createSignedInUser("idem-nokey");
  await fundWallet(noKeyUser.userId, 10_000);

  const depositRes = await api(noKeyUser.token, "POST", "/wallet/deposit", { amount: 500 }); // deliberately NO idempotencyKey
  check("Deposit WITHOUT a client idempotencyKey still succeeds exactly as before (200/201)", depositRes.status === 200 || depositRes.status === 201, depositRes.data);

  const { data: depositTx } = await supabase.from("transactions").select("idempotency_key").eq("id", depositRes.data.transactionId).maybeSingle();
  check("A server-generated idempotency_key (srv- prefix) was stored, not left null", !!depositTx?.idempotency_key && depositTx.idempotency_key.startsWith("srv-"), depositTx);

  // A client THAT DOES send a key has it honoured, namespaced by user (D3, 2026-10-25): stored as <userId>:<key>.
  const explicitKey = `verify-explicit-${Date.now()}`;
  const depositRes2 = await api(noKeyUser.token, "POST", "/wallet/deposit", { amount: 250, idempotencyKey: explicitKey });
  const { data: depositTx2 } = await supabase.from("transactions").select("idempotency_key").eq("id", depositRes2.data.transactionId).maybeSingle();
  check("A client-supplied idempotencyKey is stored namespaced by user (<userId>:<key>)", depositTx2?.idempotency_key === `${noKeyUser.userId}:${explicitKey}`, depositTx2);

  // ── Summary ──────────────────────────────────────────────────────────────
  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => {
  console.error("Verification script crashed:", err);
  process.exit(1);
});
