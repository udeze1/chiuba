import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Suspense Account Flow, Account Deletion Protection, Double-Failure
 * Recovery, Reversal Safety, Admin Reversal Accounting — live end-to-end
 * verification. Same convention as every other verify_*.ts this session.
 *
 * Verifies:
 *   A. Unmatched inbound webhook credit lands in Suspense (real transaction +
 *      ledger entry + mfb_mirror move) — NOT invisible, and NO deposit-success
 *      intelligence fires (no transfer_completed event for any user).
 *   B. Admin resolving a Suspense item to a real user: atomic move, THEN (and
 *      only then) the normal deposit-success intelligence sequence fires,
 *      attributed to the resolved user.
 *   C. Admin refunding a Suspense item: debits Suspense, marks refunded,
 *      NEVER fires deposit-success intelligence.
 *   D. Two concurrent resolve attempts on the same Suspense item: exactly one
 *      succeeds.
 *   E. Account deletion is blocked by a positive balance, and by an active
 *      group membership; succeeds once every obligation is cleared.
 *   F. Double-failure recovery: a transaction seeded in the exact stranded
 *      shape is detected and recovered by the scheduler job function,
 *      idempotently (a second run doesn't double-credit).
 *   G. Admin reversal accounting: reversing a withdrawal correctly debits
 *      chiuba_operating (not a one-sided credit); reversing an unsupported
 *      type (transfer) is correctly rejected.
 *   H. transaction_reversals' DB-level uniqueness holds under a real
 *      concurrent double-reverse attempt.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_suspense_deletion_recovery_reversal.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { createClient } from "@supabase/supabase-js";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { creditAccount, debitAccount } from "../src/lib/ledger";
import { insertIdempotentTransaction } from "../src/lib/idempotency";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount } from "../src/lib/groupAccounts";
import { getSuspenseAccount, getChiubaOperatingAccount } from "../src/lib/platformAccounts";
import { recoverStrandedTransactions } from "../src/lib/strandedTransactionRecovery";

const API = "http://localhost:3000";
const ORG_ID = process.env.CHIUBA_ORG_ID!;

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) { console.log(`  PASS  ${label}`); }
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function createSignedInUser(emailPrefix: string) {
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const email = `${emailPrefix}-${unique}@chiuba-susp-verify.test`;
  const phone = `+2346${unique.slice(-9).padStart(9, "0")}`;
  const password = `Verify!${unique}`;
  const { data: created, error } = await supabase.auth.admin.createUser({ email, phone, password, email_confirm: true, phone_confirm: true });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);
  const userId = created.user.id;
  const accountNumber = unique.slice(-10).padStart(10, "0");
  const referralCode = `ZZS-${unique.slice(-6)}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: phone, p_email: email, p_full_name: `ZZ_TEST_SUSP_VERIFY (${emailPrefix})`,
    p_account_number: accountNumber, p_referral_code: referralCode,
  });
  if (rpcError) throw new Error(`onboarding failed: ${rpcError.message}`);
  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);
  return { userId, token: signIn.session.access_token, accountNumber };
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

async function postWebhook(body: unknown) {
  const res = await fetch(`${API}/webhooks/vfd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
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

async function main() {
  console.log("\n=== CHiUBA — Suspense / Deletion / Recovery / Reversal Verification ===\n");

  // ── A. Unmatched inbound credit lands in Suspense ───────────────────────────
  console.log("[A] Unmatched inbound webhook credit lands in Suspense, not invisible");
  const suspenseBefore = (await getSuspenseAccount())!.balance;
  const fakeAccountNumber = `9${Date.now().toString().slice(-9)}`;
  const providerRef = `SUSP-TEST-${Date.now()}`;
  const whRes = await postWebhook({ reference: providerRef, status: "success", amount: 4321, accountNumber: fakeAccountNumber });
  check("Webhook acknowledged (200)", whRes.status === 200, whRes.data);
  check("Response reports staged=true (not silently dropped)", whRes.data?.staged === true, whRes.data);

  const suspenseAfter = (await getSuspenseAccount())!.balance;
  check("Suspense account credited by exactly the unmatched amount", suspenseAfter === suspenseBefore + 4321, { suspenseBefore, suspenseAfter });

  const { data: suspenseTx } = await supabase.from("transactions").select("id, transaction_type, status, initiated_by, metadata").eq("id", whRes.data?.transactionId).maybeSingle();
  check("A real transaction row exists for the unmatched credit", !!suspenseTx && suspenseTx.transaction_type === "suspense_credit", suspenseTx);
  check("Transaction has no initiated_by (no known user yet)", suspenseTx?.initiated_by === null, suspenseTx);
  // Two ledger entries legitimately share this transaction_id by design —
  // one for suspense itself, one for mfb_mirror (treasury.ts's
  // recordLiquidityEvent reuses the real transaction's own id to satisfy
  // the ledger_entries.transaction_id foreign key). Assert on the
  // suspense account's own entry specifically, not the total row count.
  const suspenseAccountId = (await getSuspenseAccount())!.id;
  const { data: suspenseLedgerEntries } = await supabase.from("ledger_entries").select("id, entry_type, amount, account_id").eq("transaction_id", whRes.data?.transactionId);
  const suspenseOwnEntry = suspenseLedgerEntries?.find(e => e.account_id === suspenseAccountId);
  check("A real ledger entry exists on the suspense account itself for the unmatched credit", suspenseOwnEntry?.entry_type === "credit" && suspenseOwnEntry?.amount === 4321, suspenseLedgerEntries);
  check("A parallel ledger entry exists on mfb_mirror for the same real external cash event", (suspenseLedgerEntries?.length ?? 0) === 2, suspenseLedgerEntries);

  const { data: noEventsYet } = await supabase.from("events").select("id").eq("event_type", "transfer_completed").contains("payload", { transactionId: whRes.data?.transactionId });
  check("NO transfer_completed event fired for the unresolved suspense credit (no premature intelligence)", (noEventsYet?.length ?? 0) === 0, noEventsYet);

  // ── B. Resolving Suspense to a real user fires intelligence ONLY then ──────
  console.log("\n[B] Resolving Suspense to a real user — atomic move, intelligence fires only now");
  const resolveAdmin = await createAdmin("susp-resolve-admin", "risk_officer", "reverse_transactions");
  const resolveTarget = await createSignedInUser("susp-target");

  const targetBalBefore = (await getUserAccount(resolveTarget.userId))!.balance;
  const suspenseBeforeResolve = (await getSuspenseAccount())!.balance;

  const resolveRes = await api(resolveAdmin.token, "POST", `/admin/suspense/${whRes.data?.transactionId}/resolve`, { userId: resolveTarget.userId, reason: "Live verification — matched to real user" });
  check("Resolve succeeds", resolveRes.status === 200, resolveRes.data);

  const targetBalAfter = (await getUserAccount(resolveTarget.userId))!.balance;
  const suspenseAfterResolve = (await getSuspenseAccount())!.balance;
  check("Target user credited by exactly the resolved amount", targetBalAfter === targetBalBefore + 4321, { targetBalBefore, targetBalAfter });
  check("Suspense debited by exactly the resolved amount (atomic move)", suspenseAfterResolve === suspenseBeforeResolve - 4321, { suspenseBeforeResolve, suspenseAfterResolve });

  const { data: resolvedSuspenseTx } = await supabase.from("transactions").select("metadata").eq("id", whRes.data?.transactionId).maybeSingle();
  check("Original suspense transaction marked resolved", (resolvedSuspenseTx?.metadata as Record<string, unknown>)?.resolutionStatus === "resolved", resolvedSuspenseTx);

  const { data: nowEvents } = await supabase.from("events").select("id, aggregate_id").eq("event_type", "transfer_completed").eq("transaction_id", resolveRes.data?.transactionId);
  check("transfer_completed event fires NOW, attributed to the resolved user", nowEvents?.length === 1 && nowEvents[0].aggregate_id === resolveTarget.userId, nowEvents);
  const { data: outcomeRow } = await supabase.from("operational_outcomes").select("id, status, operation_type").eq("transaction_id", resolveRes.data?.transactionId).maybeSingle();
  check("recordOutcome recorded the resolution as a real success", outcomeRow?.status === "success" && outcomeRow?.operation_type === "deposit", outcomeRow);

  // ── C. Refunding a Suspense item never fires deposit intelligence ─────────
  console.log("\n[C] Refunding a Suspense item — debits Suspense, never fires deposit intelligence");
  const fakeAccountNumber2 = `9${(Date.now() + 1).toString().slice(-9)}`;
  const providerRef2 = `SUSP-TEST-REFUND-${Date.now()}`;
  const whRes2 = await postWebhook({ reference: providerRef2, status: "success", amount: 1500, accountNumber: fakeAccountNumber2 });
  check("Second unmatched credit staged", whRes2.data?.staged === true, whRes2.data);

  const suspenseBeforeRefund = (await getSuspenseAccount())!.balance;
  const refundRes = await api(resolveAdmin.token, "POST", `/admin/suspense/${whRes2.data?.transactionId}/refund`, { reason: "Live verification — could not be matched" });
  check("Refund succeeds", refundRes.status === 200, refundRes.data);
  const suspenseAfterRefund = (await getSuspenseAccount())!.balance;
  check("Suspense debited by exactly the refunded amount", suspenseAfterRefund === suspenseBeforeRefund - 1500, { suspenseBeforeRefund, suspenseAfterRefund });

  const { data: refundEvents } = await supabase.from("events").select("id").eq("event_type", "transfer_completed").eq("transaction_id", refundRes.data?.transactionId);
  check("NO transfer_completed event fires for a refund (never resolved to a user)", (refundEvents?.length ?? 0) === 0, refundEvents);

  // ── D. Concurrent double-resolve — exactly one succeeds ────────────────────
  console.log("\n[D] Concurrent double-resolve attempt on the same Suspense item");
  const fakeAccountNumber3 = `9${(Date.now() + 2).toString().slice(-9)}`;
  const whRes3 = await postWebhook({ reference: `SUSP-TEST-RACE-${Date.now()}`, status: "success", amount: 999, accountNumber: fakeAccountNumber3 });
  const raceTarget = await createSignedInUser("susp-race-target");

  const [raceA, raceB] = await Promise.all([
    api(resolveAdmin.token, "POST", `/admin/suspense/${whRes3.data?.transactionId}/resolve`, { userId: raceTarget.userId, reason: "race A" }),
    api(resolveAdmin.token, "POST", `/admin/suspense/${whRes3.data?.transactionId}/resolve`, { userId: raceTarget.userId, reason: "race B" }),
  ]);
  // This endpoint follows the same idempotent-replay convention as every
  // other money-movement route in this codebase (deposit/withdrawal/
  // contribution) — the loser of the race gets 200 + idempotentReplay:true,
  // not a 409. The real safety property is that the money only ever moves
  // once, independent of what either response's status code says.
  check("Both concurrent resolve requests return 200 (idempotent-replay convention)", raceA.status === 200 && raceB.status === 200, { a: raceA.status, b: raceB.status });
  check("Exactly one of the two responses is the real execution, the other a replay", [raceA.data?.idempotentReplay, raceB.data?.idempotentReplay].filter(Boolean).length === 1, { a: raceA.data, b: raceB.data });
  const raceTargetBal = (await getUserAccount(raceTarget.userId))!.balance;
  check("Target credited exactly once despite the race", raceTargetBal === 999, { raceTargetBal });

  // ── E. Account deletion protection ─────────────────────────────────────────
  console.log("\n[E] Account deletion protection");
  const deletionUser = await createSignedInUser("deletion-test");
  await fundWallet(deletionUser.userId, 5000);

  const blockedRes = await api(deletionUser.token, "DELETE", "/auth/account");
  check("Deletion BLOCKED while balance is positive", blockedRes.status === 409, blockedRes.data);
  check("Block reason names the balance", (blockedRes.data?.reasons ?? []).some((r: string) => r.includes("balance")), blockedRes.data);

  // Drain the balance via a real internal transfer to a throwaway account, then retry.
  const drainTarget = await createSignedInUser("deletion-drain-target");
  await api(deletionUser.token, "POST", "/wallet/transfer", { recipientAccountNumber: (await getUserAccount(drainTarget.userId))!.account_number, amount: 5000, idempotencyKey: `verify-drain-${Date.now()}` });
  const drainedBalance = (await getUserAccount(deletionUser.userId))!.balance;
  check("Balance successfully drained to zero", drainedBalance === 0, { drainedBalance });

  const cleanDeleteRes = await api(deletionUser.token, "DELETE", "/auth/account");
  check("Deletion SUCCEEDS once every obligation is clear", cleanDeleteRes.status === 200, cleanDeleteRes.data);

  // Separately: active group membership blocks deletion even at zero balance.
  const groupMemberUser = await createSignedInUser("deletion-group-test");
  const { data: testGroup } = await supabase.from("groups").insert({
    name: `ZZ_TEST_SUSP_VERIFY_GROUP_${Date.now()}`, created_by: groupMemberUser.userId, contribution_amount: 1000,
    contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10), status: "active", current_cycle: 1, current_member_count: 1,
  }).select("id").single();
  await supabase.from("accounts").insert([
    { owner_id: testGroup!.id, owner_type: "group", account_type: "group_pool", account_number: `8${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
    { owner_id: testGroup!.id, owner_type: "group", account_type: "group_emergency_fund", account_number: `9${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
  ]);
  await supabase.from("group_members").insert({ group_id: testGroup!.id, user_id: groupMemberUser.userId, role: "leader", status: "active" });

  const groupBlockedRes = await api(groupMemberUser.token, "DELETE", "/auth/account");
  check("Deletion BLOCKED by an active group membership even with zero balance", groupBlockedRes.status === 409, groupBlockedRes.data);
  check("Block reason names the group obligation", (groupBlockedRes.data?.reasons ?? []).some((r: string) => r.toLowerCase().includes("group")), groupBlockedRes.data);

  // ── F. Double-failure recovery ──────────────────────────────────────────────
  console.log("\n[F] Double-failure recovery — deterministic, idempotent");
  const recoveryUser = await createSignedInUser("recovery-test");
  await fundWallet(recoveryUser.userId, 10_000);
  const recoveryAccount = (await getUserAccount(recoveryUser.userId))!;

  // Seed a transaction in the EXACT stranded shape the real code produces:
  // debit already happened (simulated directly), provider failed, and the
  // automatic reversal ALSO failed — status='failed', requiresManualReview.
  const strandedTxId = uuidv4();
  await insertIdempotentTransaction({
    id: strandedTxId, reference: `WDR-STRANDED-${Date.now()}`, transaction_type: "withdrawal", status: "pending",
    total_amount: 2000, currency: "NGN", initiated_by: recoveryUser.userId,
    metadata: { account_id: recoveryAccount.id, bank_code: "044", bank_account_number: "0000000000" },
  });
  await debitAccount({ accountId: recoveryAccount.id, transactionId: strandedTxId, amount: 2000, description: "ZZ test stranded withdrawal debit", referenceType: "withdrawal" });
  await supabase.from("transactions").update({
    status: "failed", metadata: { account_id: recoveryAccount.id, bank_code: "044", bank_account_number: "0000000000", requiresManualReview: true, manualReviewReason: "reversal_failed_after_provider_failure" },
  }).eq("id", strandedTxId);

  const balBeforeRecovery = (await getUserAccount(recoveryUser.userId))!.balance;
  const recoveryResult1 = await recoverStrandedTransactions();
  check("Recovery job finds and recovers the seeded stranded transaction", recoveryResult1.recovered >= 1, recoveryResult1);

  const balAfterRecovery = (await getUserAccount(recoveryUser.userId))!.balance;
  check("User credited back exactly the stranded amount", balAfterRecovery === balBeforeRecovery + 2000, { balBeforeRecovery, balAfterRecovery });

  const { data: strandedTxAfter } = await supabase.from("transactions").select("status, metadata").eq("id", strandedTxId).maybeSingle();
  check("Stranded transaction correctly marked reversed", strandedTxAfter?.status === "reversed", strandedTxAfter);

  // Idempotency: run it again — must NOT double-credit.
  const recoveryResult2 = await recoverStrandedTransactions();
  const balAfterSecondRun = (await getUserAccount(recoveryUser.userId))!.balance;
  check("Running recovery again does NOT double-credit (idempotent)", balAfterSecondRun === balAfterRecovery, { balAfterRecovery, balAfterSecondRun, recoveryResult2 });

  // ── G. Admin reversal accounting fix ────────────────────────────────────────
  console.log("\n[G] Admin reversal accounting — funded from chiuba_operating, type-restricted");
  const reversalAdmin2 = await createAdmin("reversal-admin2", "risk_officer", "reverse_transactions");
  const reversalUser = await createSignedInUser("reversal-test");
  await fundWallet(reversalUser.userId, 20_000);

  const wdRes = await api(reversalUser.token, "POST", "/wallet/withdraw", { bankCode: "044", bankAccountNumber: "0000000000", amount: 3000, idempotencyKey: `verify-reversal-wd-${Date.now()}` });
  check("Withdrawal succeeds (setup for reversal test)", wdRes.status === 200 || wdRes.status === 201, wdRes.data);

  const opBalBeforeReversal = (await getChiubaOperatingAccount())!.balance;
  const userBalBeforeReversal = (await getUserAccount(reversalUser.userId))!.balance;
  const reverseRes = await api(reversalAdmin2.token, "POST", `/admin/transactions/${wdRes.data?.transactionId}/reverse`, { reason: "Live verification reversal" });
  check("Admin reversal of a withdrawal succeeds", reverseRes.status === 200, reverseRes.data);

  const opBalAfterReversal = (await getChiubaOperatingAccount())!.balance;
  const userBalAfterReversal = (await getUserAccount(reversalUser.userId))!.balance;
  check("chiuba_operating DEBITED by the reversal amount (real double-entry, not a one-sided credit)", opBalAfterReversal === opBalBeforeReversal - 3000, { opBalBeforeReversal, opBalAfterReversal });
  check("User credited back exactly the reversal amount", userBalAfterReversal === userBalBeforeReversal + 3000, { userBalBeforeReversal, userBalAfterReversal });

  // Unsupported type (transfer) is correctly rejected.
  const transferPartner = await createSignedInUser("reversal-transfer-partner");
  const transferRes = await api(reversalUser.token, "POST", "/wallet/transfer", { recipientAccountNumber: (await getUserAccount(transferPartner.userId))!.account_number, amount: 1000, idempotencyKey: `verify-reversal-transfer-${Date.now()}` });
  const rejectRes = await api(reversalAdmin2.token, "POST", `/admin/transactions/${transferRes.data?.transactionId}/reverse`, { reason: "Should be rejected" });
  check("Reversing an unsupported type (transfer) is explicitly rejected, not silently mis-accounted", rejectRes.status === 400, rejectRes.data);

  // ── H. transaction_reversals DB-level uniqueness under real concurrency ────
  console.log("\n[H] transaction_reversals uniqueness under real concurrency");
  const doubleReverseUser = await createSignedInUser("double-reverse-test");
  await fundWallet(doubleReverseUser.userId, 20_000);
  const wdRes2 = await api(doubleReverseUser.token, "POST", "/wallet/withdraw", { bankCode: "044", bankAccountNumber: "0000000000", amount: 1000, idempotencyKey: `verify-double-rev-${Date.now()}` });

  const [revA, revB] = await Promise.all([
    api(reversalAdmin2.token, "POST", `/admin/transactions/${wdRes2.data?.transactionId}/reverse`, { reason: "concurrent A" }),
    api(reversalAdmin2.token, "POST", `/admin/transactions/${wdRes2.data?.transactionId}/reverse`, { reason: "concurrent B" }),
  ]);
  const revStatuses = [revA.status, revB.status].sort();
  check("Of two concurrent reversal attempts on the same transaction, exactly one succeeds", revStatuses[0] === 200 && (revStatuses[1] === 409 || revStatuses[1] === 500), { a: revA.status, b: revB.status });
  const { data: reversalRows } = await supabase.from("transaction_reversals").select("id").eq("transaction_id", wdRes2.data?.transactionId);
  check("Exactly one transaction_reversals row exists (DB-level uniqueness held)", reversalRows?.length === 1, reversalRows);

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
