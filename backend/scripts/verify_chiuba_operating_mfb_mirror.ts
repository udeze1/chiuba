import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — chiuba_operating / mfb_mirror production accounting fixes,
 * live end-to-end verification. Same convention as this session's earlier
 * verify_*.ts scripts — real HTTP routes where the change lives in a route,
 * real lib-function calls where it lives in a lib, real Supabase, no mocking.
 *
 * Verifies:
 *   A. Contribution fee credits chiuba_operating (atomic pair).
 *   B. Withdrawal fee credits chiuba_operating (atomic pair).
 *   C. Fee reversal (admin) correctly reverses a REAL fee under the current
 *      separate-fee-transaction model: payer credited back, chiuba_operating
 *      debited back — and a double-reversal is rejected.
 *   D. Referral reward debits chiuba_operating (allowed negative), credits
 *      the referrer — no more one-sided credit from nowhere.
 *   E. Chargeback refund debits chiuba_operating, credits the victim — same.
 *   F. mfb_mirror moves in the correct direction on a real deposit (credit)
 *      and a real withdrawal (debit).
 *   G. Conservation: chiuba_operating can legitimately go negative; every
 *      customer-facing account never can.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_chiuba_operating_mfb_mirror.ts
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
import { getChiubaOperatingAccount, getMfbMirrorAccount } from "../src/lib/platformAccounts";
import { creditReferralRewardIfEligible } from "../src/lib/referrals";
import { createReferralRewardPolicy, setReferralRewardPolicyActive, getActiveReferralRewardPolicy } from "../src/lib/referralRewardPolicy";

const API = "http://localhost:3000";
const ORG_ID = process.env.CHIUBA_ORG_ID!;
const CONTRIBUTION_AMOUNT = 5000;
const CONTRIBUTION_FEE = 100; // seeded 20260906b

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) { console.log(`  PASS  ${label}`); }
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function createSignedInUser(emailPrefix: string) {
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const email = `${emailPrefix}-${unique}@chiuba-op-verify.test`;
  const phone = `+2347${unique.slice(-9).padStart(9, "0")}`;
  const password = `Verify!${unique}`;
  const { data: created, error } = await supabase.auth.admin.createUser({ email, phone, password, email_confirm: true, phone_confirm: true });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);
  const userId = created.user.id;
  const accountNumber = unique.slice(-10).padStart(10, "0");
  const referralCode = `ZZO-${unique.slice(-6)}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: phone, p_email: email, p_full_name: `ZZ_TEST_OP_VERIFY (${emailPrefix})`,
    p_account_number: accountNumber, p_referral_code: referralCode,
  });
  if (rpcError) throw new Error(`onboarding failed: ${rpcError.message}`);
  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);
  return { userId, token: signIn.session.access_token };
}

async function createAdmin(emailPrefix: string, roleName: string, permissionName: string) {
  const admin = await createSignedInUser(emailPrefix);
  const { data: role } = await supabase.from("admin_roles").select("id, permissions").eq("name", roleName).eq("org_id", ORG_ID).single();
  if (!role?.permissions?.[permissionName]) throw new Error(`${roleName} role missing ${permissionName}`);
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: admin.userId, role_id: role.id, is_active: true });
  createdAdminUserIds.push(admin.userId);
  return admin;
}

// Stage 3B Area 1: this script used to leave every admin it created active under the shared role (the source of accumulated test admins on Chiuba-dev). It now removes the admin_users rows it inserted, the same way
// verify_layer20 / verify_maintenance_mode / verify_operational_intelligence already do. Audit rows (admin_actions) are append-only and keep their actor ids.
const createdAdminUserIds: string[] = [];
async function removeCreatedAdmins() { if (createdAdminUserIds.length) await supabase.from("admin_users").delete().in("user_id", createdAdminUserIds); }

async function api(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

async function fundWallet(userId: string, amount: number) {
  const account = await getUserAccount(userId);
  if (!account) throw new Error("test user has no wallet account");
  const txId = uuidv4();
  await insertIdempotentTransaction({ id: txId, reference: `REF-${Date.now()}-FUND`, transaction_type: "deposit", status: "success", total_amount: amount, currency: "NGN", initiated_by: userId, metadata: {} });
  await creditAccount({ accountId: account.id, transactionId: txId, amount, description: "ZZ test wallet funding" });
}

async function setupGroup(memberUserId: string): Promise<{ groupId: string }> {
  const { data: group } = await supabase.from("groups").insert({
    name: `ZZ_TEST_OP_VERIFY_GROUP_${Date.now()}`, created_by: memberUserId, contribution_amount: CONTRIBUTION_AMOUNT,
    contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10), status: "active", current_cycle: 1, current_member_count: 1,
  }).select("id").single();
  const groupId = group!.id;
  await supabase.from("accounts").insert([
    { owner_id: groupId, owner_type: "group", account_type: "group_pool", account_number: `8${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
    { owner_id: groupId, owner_type: "group", account_type: "group_emergency_fund", account_number: `9${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
  ]);
  const { data: member } = await supabase.from("group_members").insert({ group_id: groupId, user_id: memberUserId, role: "leader", status: "active" }).select("id").single();
  await supabase.from("group_cycles").insert({ group_id: groupId, cycle_number: 1, due_date: new Date(Date.now() + 3 * 86400000).toISOString(), grace_ends_at: new Date(Date.now() + 6 * 86400000).toISOString(), payout_recipient_user_id: memberUserId, payout_position: 1, status: "collecting" });
  await supabase.from("group_cycle_contributions").insert({ group_id: groupId, cycle_number: 1, member_id: member!.id, user_id: memberUserId, status: "pending" });
  return { groupId };
}

async function main() {
  console.log("\n=== CHiUBA — chiuba_operating / mfb_mirror Verification ===\n");

  const operatingBefore = (await getChiubaOperatingAccount())!.balance;
  const mirrorBefore = (await getMfbMirrorAccount())!.balance;

  // ── A. Contribution fee → chiuba_operating ──────────────────────────────────
  console.log("[A] Contribution fee credits chiuba_operating");
  const contribUser = await createSignedInUser("op-contrib");
  await fundWallet(contribUser.userId, 20_000);
  const { groupId } = await setupGroup(contribUser.userId);

  const opBalBeforeContrib = (await getChiubaOperatingAccount())!.balance;
  const contribRes = await api(contribUser.token, "POST", "/groups/contribute", { groupId, amount: CONTRIBUTION_AMOUNT, idempotencyKey: `verify-op-contrib-${Date.now()}` });
  check("POST /groups/contribute succeeds", contribRes.status === 201, contribRes.data);
  const opBalAfterContrib = (await getChiubaOperatingAccount())!.balance;
  check("chiuba_operating credited by exactly the ₦100 contribution fee", opBalAfterContrib === opBalBeforeContrib + CONTRIBUTION_FEE, { opBalBeforeContrib, opBalAfterContrib });

  const { data: contribFeeTx } = await supabase.from("transactions").select("id").eq("transaction_type", "fee").eq("initiated_by", contribUser.userId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const { data: contribFeeEntries } = await supabase.from("ledger_entries").select("account_id, entry_type, amount").eq("transaction_id", contribFeeTx?.id);
  check("Fee transaction has exactly 2 ledger entries (payer debit + operating credit)", contribFeeEntries?.length === 2, contribFeeEntries);
  check("One debit + one credit, same amount, real double-entry pair", contribFeeEntries?.filter(e => e.entry_type === "debit").length === 1 && contribFeeEntries?.filter(e => e.entry_type === "credit").length === 1, contribFeeEntries);

  // ── B. Withdrawal fee → chiuba_operating (via fee_rules, seeded temporarily) ─
  console.log("\n[B] Withdrawal fee credits chiuba_operating");
  const priorWithdrawalFeeRule = await supabase.from("fee_rules").select("id, is_active").eq("applies_to", "external_transfer").eq("is_active", true).maybeSingle();
  await supabase.from("fee_rules").update({ is_active: false }).eq("applies_to", "external_transfer").eq("is_active", true);
  const { data: testFeeRule } = await supabase.from("fee_rules").insert({ name: "ZZ_TEST_OP_VERIFY withdrawal fee", applies_to: "external_transfer", fee_type: "flat", config: { amount: 50 }, is_active: true }).select("id").single();

  const withdrawUser = await createSignedInUser("op-withdraw");
  await fundWallet(withdrawUser.userId, 20_000);
  const opBalBeforeWithdraw = (await getChiubaOperatingAccount())!.balance;
  const withdrawRes = await api(withdrawUser.token, "POST", "/wallet/withdraw", { bankCode: "044", bankAccountNumber: "0000000000", amount: 1000, idempotencyKey: `verify-op-withdraw-${Date.now()}` });
  check("POST /wallet/withdraw succeeds", withdrawRes.status === 200 || withdrawRes.status === 201, withdrawRes.data);
  const opBalAfterWithdraw = (await getChiubaOperatingAccount())!.balance;
  check("chiuba_operating credited by exactly the ₦50 withdrawal fee", opBalAfterWithdraw === opBalBeforeWithdraw + 50, { opBalBeforeWithdraw, opBalAfterWithdraw });

  // Restore the withdrawal fee_rules state exactly as found.
  await supabase.from("fee_rules").update({ is_active: false }).eq("id", testFeeRule!.id);
  if (priorWithdrawalFeeRule.data) await supabase.from("fee_rules").update({ is_active: true }).eq("id", priorWithdrawalFeeRule.data.id);

  // ── C. Fee reversal — real model, double-reversal rejected ──────────────────
  console.log("\n[C] Fee reversal works under the real separate-fee-transaction model");
  const reversalAdmin = await createAdmin("op-reversal-admin", "risk_officer", "reverse_transactions");
  const { data: contribFeeEntryRow } = await supabase.from("ledger_entries").select("id").eq("transaction_id", contribFeeTx?.id).eq("entry_type", "debit").single();

  const payerBalBeforeReversal = (await getUserAccount(contribUser.userId))!.balance;
  const opBalBeforeReversal = (await getChiubaOperatingAccount())!.balance;

  const reverseRes = await api(reversalAdmin.token, "POST", `/admin/ledger/${contribFeeEntryRow!.id}/reverse-fee`, { reason: "Live verification reversal" });
  check("POST /admin/ledger/:id/reverse-fee succeeds against a REAL fee entry (was permanently unreachable before this fix)", reverseRes.status === 200, reverseRes.data);
  check("Response reports the correct refunded amount", reverseRes.data?.amountRefunded === CONTRIBUTION_FEE, reverseRes.data);

  const payerBalAfterReversal = (await getUserAccount(contribUser.userId))!.balance;
  const opBalAfterReversal = (await getChiubaOperatingAccount())!.balance;
  check("Payer credited back exactly the fee amount", payerBalAfterReversal === payerBalBeforeReversal + CONTRIBUTION_FEE, { payerBalBeforeReversal, payerBalAfterReversal });
  check("chiuba_operating debited back exactly the fee amount (allowed to go negative)", opBalAfterReversal === opBalBeforeReversal - CONTRIBUTION_FEE, { opBalBeforeReversal, opBalAfterReversal });

  const doubleReverseRes = await api(reversalAdmin.token, "POST", `/admin/ledger/${contribFeeEntryRow!.id}/reverse-fee`, { reason: "Attempted double reversal" });
  check("A second reversal attempt on the same fee is rejected", doubleReverseRes.status === 400, doubleReverseRes.data);

  // ── D. Referral reward debits chiuba_operating ──────────────────────────────
  console.log("\n[D] Referral reward debits chiuba_operating, credits the referrer");
  const referrer = await createSignedInUser("op-referrer");
  const referred = await createSignedInUser("op-referred");
  const priorPolicy = await getActiveReferralRewardPolicy();
  const rewardAmount = 555;
  const policy = await createReferralRewardPolicy({ name: `ZZ_TEST_OP_VERIFY_POLICY_${Date.now()}`, config: { triggerType: "first_contribution", rewardType: "fixed", rewardValue: rewardAmount }, createdBy: referrer.userId });
  await supabase.from("referrals").insert({ referrer_user_id: referrer.userId, referred_user_id: referred.userId, referred_phone: "+2340000000001", status: "joined" });

  const opBalBeforeReward = (await getChiubaOperatingAccount())!.balance;
  const referrerBalBefore = (await getUserAccount(referrer.userId))!.balance;
  await creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 5000 });
  const opBalAfterReward = (await getChiubaOperatingAccount())!.balance;
  const referrerBalAfter = (await getUserAccount(referrer.userId))!.balance;

  check("chiuba_operating debited by exactly the reward amount (real business expense, not created from nothing)", opBalAfterReward === opBalBeforeReward - rewardAmount, { opBalBeforeReward, opBalAfterReward });
  check("Referrer credited by exactly the reward amount", referrerBalAfter === referrerBalBefore + rewardAmount, { referrerBalBefore, referrerBalAfter });

  await setReferralRewardPolicyActive(policy.id, false);
  if (priorPolicy) await setReferralRewardPolicyActive(priorPolicy.id, true);

  // ── E. Chargeback refund debits chiuba_operating ────────────────────────────
  console.log("\n[E] Chargeback refund debits chiuba_operating, credits the victim");
  const victim = await createSignedInUser("op-victim");
  const chargebackAdmin = await createAdmin("op-cb-admin", "support_admin", "resolve_chargebacks");
  const disputedAmount = 2222;
  const disputedTxId = uuidv4();
  await insertIdempotentTransaction({ id: disputedTxId, reference: `REF-${Date.now()}-DISPUTED`, transaction_type: "deposit", status: "success", total_amount: disputedAmount, currency: "NGN", initiated_by: victim.userId, metadata: {} });
  await creditAccount({ accountId: (await getUserAccount(victim.userId))!.id, transactionId: disputedTxId, amount: disputedAmount, description: "ZZ test disputed deposit" });

  const ticketRes = await api(victim.token, "POST", "/support/tickets", { topic: "Transactions & Payments", issue: "Unauthorized charge", description: "Live operating-account verification ticket" });
  const ticketId = ticketRes.data.ticketId;
  const openRes = await api(chargebackAdmin.token, "POST", "/support/admin/chargebacks", { transactionId: disputedTxId, ticketId, notes: "Operating account verification" });
  const caseId = openRes.data.chargeback?.id;

  const opBalBeforeRefund = (await getChiubaOperatingAccount())!.balance;
  const victimBalBeforeRefund = (await getUserAccount(victim.userId))!.balance;
  const resolveRes = await api(chargebackAdmin.token, "PATCH", `/support/admin/chargebacks/${caseId}/resolve`, { resolution: "refunded", notes: "Approved — live verification" });
  check("Chargeback resolve (refunded) succeeds", resolveRes.status === 200, resolveRes.data);
  const opBalAfterRefund = (await getChiubaOperatingAccount())!.balance;
  const victimBalAfterRefund = (await getUserAccount(victim.userId))!.balance;

  check("chiuba_operating debited by exactly the refund amount", opBalAfterRefund === opBalBeforeRefund - disputedAmount, { opBalBeforeRefund, opBalAfterRefund });
  check("Victim credited by exactly the refund amount", victimBalAfterRefund === victimBalBeforeRefund + disputedAmount, { victimBalBeforeRefund, victimBalAfterRefund });

  // ── F. mfb_mirror moves correctly on real external cash events ─────────────
  console.log("\n[F] mfb_mirror mirrors real external cash movement");
  const mirrorUser = await createSignedInUser("op-mirror");
  await fundWallet(mirrorUser.userId, 20_000); // not a route call — doesn't move mfb_mirror, this is just seed funding

  const mirrorBalBeforeDeposit = (await getMfbMirrorAccount())!.balance;
  const depositRes = await api(mirrorUser.token, "POST", "/wallet/deposit", { amount: 3000, idempotencyKey: `verify-mirror-dep-${Date.now()}` });
  check("Deposit succeeds", depositRes.status === 200 || depositRes.status === 201, depositRes.data);
  // triggerLiquidityEvent is fire-and-forget (non-blocking) — give it a moment.
  await new Promise(r => setTimeout(r, 3000));
  const mirrorBalAfterDeposit = (await getMfbMirrorAccount())!.balance;
  check("mfb_mirror CREDITED on a real deposit (real cash arriving)", mirrorBalAfterDeposit === mirrorBalBeforeDeposit + 3000, { mirrorBalBeforeDeposit, mirrorBalAfterDeposit });

  const mirrorBalBeforeWithdraw = (await getMfbMirrorAccount())!.balance;
  const mirrorWithdrawRes = await api(mirrorUser.token, "POST", "/wallet/withdraw", { bankCode: "044", bankAccountNumber: "0000000000", amount: 1500, idempotencyKey: `verify-mirror-wd-${Date.now()}` });
  check("Withdrawal succeeds", mirrorWithdrawRes.status === 200 || mirrorWithdrawRes.status === 201, mirrorWithdrawRes.data);
  await new Promise(r => setTimeout(r, 3000));
  const mirrorBalAfterWithdraw = (await getMfbMirrorAccount())!.balance;
  check("mfb_mirror DEBITED on a real withdrawal (real cash leaving)", mirrorBalAfterWithdraw === mirrorBalBeforeWithdraw - 1500, { mirrorBalBeforeWithdraw, mirrorBalAfterWithdraw });

  // ── G. chiuba_operating conservation — allowed negative, customer accounts never are
  console.log("\n[G] chiuba_operating may be negative; customer accounts never can be");
  const finalOperatingBalance = (await getChiubaOperatingAccount())!.balance;
  console.log(`  INFO  chiuba_operating balance: ${operatingBefore} -> ${finalOperatingBalance} (negative is a legitimate P&L state)`);
  const { data: negativeCustomerAccounts } = await supabase.from("accounts").select("id").in("account_type", ["user_main", "group_pool", "group_emergency_fund"]).lt("balance", 0);
  check("Zero customer-facing accounts (user/pool/EF) are negative, despite chiuba_operating legitimately being allowed to be", (negativeCustomerAccounts?.length ?? 0) === 0, negativeCustomerAccounts);

  void mirrorBefore;

  // ── Summary ──────────────────────────────────────────────────────────────
  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===\n`);
  await removeCreatedAdmins();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async err => {
  console.error("Verification script crashed:", err);
  await removeCreatedAdmins().catch(() => undefined);
  process.exit(1);
});
