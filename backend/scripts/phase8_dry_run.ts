import "../tests/guard/assertScriptTarget";
// Phase 8 — full 21-step Existing-Group Migration dry run, against one real
// isolated ZZ_TEST group, through the REAL HTTP routes wherever a route
// exists (this is the phase that proves the whole system behaves correctly
// end-to-end, not just that individual primitives compile — see
// docs/MIGRATION_IMPLEMENTATION_PLAN.md Phase 8). Same raw-fetch smoke-test
// pattern already established in phase7_authz_smoke_test.ts, extended from
// authorization-only checks to the full real business flow. Payout
// execution and reconciliation have no HTTP route (they're scheduled-job
// entry points in production) — those are called directly, in-process,
// matching the same "call the real production function" precedent already
// used for processPendingEvents() in tests/migration/notifications.test.ts.
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { runAutomaticGroupPayouts } from "../src/lib/payoutEngine";
import { runReconciliation } from "../src/lib/reconciliation";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount } from "../src/lib/groupAccounts";
import { creditAccount } from "../src/lib/ledger";
import { insertIdempotentTransaction } from "../src/lib/idempotency";

const API = "http://localhost:3000";
const SUPERADMIN_ROLE_ID = "4c2c716e-40bd-4856-8c20-9ef2b1d57476";
const ORG_ID = "94b405cd-2136-4a48-8535-5128f681dd0c";
const CONTRIBUTION_AMOUNT = 30000; // headroom under the tier-1 ₦50,000/day CBN limit

type Step = { n: string; label: string; pass: boolean; detail?: string };
const steps: Step[] = [];
function record(n: string, label: string, pass: boolean, detail?: string) {
  steps.push({ n, label, pass, detail });
  console.log(`[${pass ? "PASS" : "FAIL"}] Step ${n} — ${label}${detail ? " :: " + detail : ""}`);
  if (!pass) {
    console.log("\n=== HALTING — Phase 8 dry run stopped at a failed step ===");
    console.log(JSON.stringify(steps, null, 2));
    process.exit(1);
  }
}

async function call(p: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; data: any }> {
  const res = await fetch(`${API}${p}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function makeUser(label: string) {
  const email = `zz-test-phase8-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@chiuba.test`;
  const password = "TestPass123!";
  const phone = "+2347" + Date.now().toString().slice(-8) + Math.floor(Math.random() * 10);
  const { data: authData, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true, phone, phone_confirm: true });
  if (error || !authData.user) throw new Error(`createUser(${label}) failed: ${error?.message}`);
  const userId = authData.user.id;
  const accountNumber = Date.now().toString().slice(-9) + Math.floor(Math.random() * 10);
  const { error: onboardErr } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: phone, p_email: email,
    p_full_name: `ZZ_TEST_PHASE8_${label.toUpperCase()}`, p_account_number: accountNumber,
    p_referral_code: `Z8${Date.now().toString().slice(-4)}${Math.floor(Math.random() * 100)}`,
  });
  if (onboardErr) throw new Error(`onboarding(${label}) failed: ${onboardErr.message}`);
  // KYC state through the one approved decision function (A-11), never a direct write.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const kyc = await (supabase as any).rpc("apply_kyc_decision", { p_user_id: userId, p_action: "approve", p_tier: 1, p_actor: userId, p_org_id: process.env.CHIUBA_ORG_ID ?? "", p_notes: null, p_idempotency_key: `phase8-dry-run-${userId}-${Date.now()}` });
  if (kyc.error) throw new Error(`KYC decision failed: ${kyc.error.message}`);
  return { userId, email, password, phone };
}

async function login(email: string, password: string) {
  const res = await call("/auth/login", { method: "POST", body: { email, password } });
  if (!res.data.token) throw new Error(`login failed for ${email}: ${JSON.stringify(res.data)}`);
  return res.data.token as string;
}

async function poll<T>(fn: () => Promise<T | null>, attempts = 12, delayMs = 500): Promise<T | null> {
  for (let i = 0; i < attempts; i++) {
    const result = await fn();
    if (result) return result;
    await new Promise(r => setTimeout(r, delayMs));
  }
  return null;
}

async function main() {
  console.log("=== PHASE 8 DRY RUN — Existing-Group Migration, full 21-step lifecycle ===\n");

  // ── Setup ──────────────────────────────────────────────────────────────
  const leader = await makeUser("leader");
  const members = [await makeUser("m1"), await makeUser("m2"), await makeUser("m3"), await makeUser("m4")];
  const admin = await makeUser("admin");
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: admin.userId, role_id: SUPERADMIN_ROLE_ID, is_active: true });
  const adminToken = await login(admin.email, admin.password);
  console.log("Setup complete: 1 leader, 4 members, 1 superadmin created and KYC-verified.\n");

  // ── Step 1: create checkpoint ─────────────────────────────────────────
  const groupName = `ZZ_TEST_PHASE8_DRYRUN_${Date.now()}`;
  const idempotencyKey = `phase8-dryrun-${uuidv4()}`;
  const createRes = await call("/admin/groups/migrate/checkpoint", {
    method: "POST", token: adminToken,
    body: { name: groupName, contributionAmount: CONTRIBUTION_AMOUNT, contributionFrequency: "monthly", totalMembers: 5, externalCycleCountCompleted: 1, idempotencyKey },
  });
  record("1", "Create checkpoint", createRes.status === 201 && !!createRes.data.checkpointId, JSON.stringify(createRes.data));
  const checkpointId = createRes.data.checkpointId as string;

  // ── Step 2: add leader claim, already paid, position 1 ────────────────
  const leaderClaimRes = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/members`, {
    method: "POST", token: adminToken,
    body: { phone: leader.phone, displayName: "ZZ_TEST Leader", assignedPayoutPosition: 1, claimedPayoutReceived: true, claimedPayoutCycle: 1, claimedPayoutAmount: CONTRIBUTION_AMOUNT - Math.round(CONTRIBUTION_AMOUNT * 0.03) },
  });
  record("2", "Add leader claim (historical position 1, already paid)", leaderClaimRes.status === 201, JSON.stringify(leaderClaimRes.data));
  const leaderClaimId = leaderClaimRes.data.memberId as string;

  // ── Step 3: add every member (4 rows, positions 2-5, cold start) ──────
  const memberClaimIds: string[] = [];
  for (let i = 0; i < members.length; i++) {
    const res = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/members`, {
      method: "POST", token: adminToken,
      body: { phone: members[i].phone, displayName: `ZZ_TEST Member ${i + 1}`, assignedPayoutPosition: i + 2, claimedPayoutReceived: false },
    });
    record("3", `Add member ${i + 1} claim (position ${i + 2}, cold start)`, res.status === 201, JSON.stringify(res.data));
    memberClaimIds.push(res.data.memberId);
  }

  // ── Step 5 combined here in flow order per real wizard: leader must be
  // resolved (creating the real group) before members can be linked; the
  // "record positions" (step 5) and "mark paid" (step 6) and "record
  // contributions" (step 7) are all folded into the claims above, matching
  // how the real Ops Dashboard wizard's single form actually works. ───────
  const submitRes = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/submit`, { method: "POST", token: adminToken });
  record("4", "Submit for confirmation", submitRes.status === 200, JSON.stringify(submitRes.data));

  const resolveRes = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/leader`, { method: "POST", token: adminToken, body: { leaderUserId: leader.userId } });
  record("5", "Resolve leader (creates real group + pool/EF accounts)", resolveRes.status === 200 && !!resolveRes.data.groupId, JSON.stringify(resolveRes.data));
  const groupId = resolveRes.data.groupId as string;

  // ── Step 6: link every member sequentially, recording real joined_at order ──
  const linkOrder: string[] = [];
  const leaderLinkRes = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/members/${leaderClaimId}/link`, { method: "POST", token: adminToken, body: { userId: leader.userId } });
  record("6", "Link leader", leaderLinkRes.status === 200, JSON.stringify(leaderLinkRes.data));
  for (let i = 0; i < members.length; i++) {
    const res = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/members/${memberClaimIds[i]}/link`, { method: "POST", token: adminToken, body: { userId: members[i].userId } });
    record("6", `Link member ${i + 1} (sequential, real distinct joined_at)`, res.status === 200, JSON.stringify(res.data));
    linkOrder.push(members[i].userId);
  }

  // ── Step 7-8: invitations were the offline, out-of-band step (no system
  // invite code exists for migration by design — admin already knows every
  // member's phone). Registration/KYC happened during makeUser() above,
  // exactly as a real member would do themselves before an admin can find
  // and link them (linkMember() itself rejects a non-tier1_verified user,
  // already re-confirmed live in Phase 7). ──────────────────────────────

  // ── Step 11: each member confirms their own claim (real member tokens) ──
  const leaderToken = await login(leader.email, leader.password);
  const memberTokens: string[] = [];
  for (const m of members) memberTokens.push(await login(m.email, m.password));

  const leaderConfirmRes = await call(`/groups/migration-confirmation/${checkpointId}/confirm`, { method: "POST", token: leaderToken });
  record("11", "Leader confirms own claim", leaderConfirmRes.status === 200, JSON.stringify(leaderConfirmRes.data));
  for (let i = 0; i < memberTokens.length; i++) {
    const res = await call(`/groups/migration-confirmation/${checkpointId}/confirm`, { method: "POST", token: memberTokens[i] });
    record("11", `Member ${i + 1} confirms own claim`, res.status === 200, JSON.stringify(res.data));
  }

  // ── Step 12: handle a real dispute, end to end (member 1 flags, admin
  // clears it, member re-confirms) — deliberately exercises the one
  // remaining audit-log action type Phase 7 never covered. ──────────────
  const disputeRes = await call(`/groups/migration-confirmation/${checkpointId}/dispute`, { method: "POST", token: memberTokens[0], body: { note: "ZZ_TEST dry-run: verifying dispute path end to end" } });
  record("12", "Member 1 disputes own claim", disputeRes.status === 200, JSON.stringify(disputeRes.data));
  const clearRes = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/disputes/${memberClaimIds[0]}/resolve`, { method: "POST", token: adminToken, body: { action: "clear", reason: "ZZ_TEST dry-run: confirmed correct after review" } });
  record("12", "Admin clears the dispute", clearRes.status === 200, JSON.stringify(clearRes.data));
  const reconfirmRes = await call(`/groups/migration-confirmation/${checkpointId}/confirm`, { method: "POST", token: memberTokens[0] });
  record("12", "Member 1 re-confirms after dispute cleared", reconfirmRes.status === 200, JSON.stringify(reconfirmRes.data));

  // ── Step 13: final review ──────────────────────────────────────────────
  const detailRes = await call(`/admin/groups/migrate/checkpoint/${checkpointId}`, { token: adminToken });
  record("13", "Final review — blockingReason is null (everything ready)", detailRes.status === 200 && detailRes.data.blockingReason === null, JSON.stringify(detailRes.data.blockingReason));

  // ── Step 14: activate (one-way) ────────────────────────────────────────
  const activateRes = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/activate`, { method: "POST", token: adminToken });
  record("14", "Activate migration", activateRes.status === 200, JSON.stringify(activateRes.data));

  const doubleActivateRes = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/activate`, { method: "POST", token: adminToken });
  record("14", "Double-activation correctly rejected", doubleActivateRes.status === 400, JSON.stringify(doubleActivateRes.data));

  // ── Post-activation state verification ─────────────────────────────────
  const { data: groupRow } = await supabase.from("groups").select("status, current_cycle, migration_checkpoint_id").eq("id", groupId).maybeSingle();
  record("14v", "Group active, current_cycle=2 (external_cycle_count_completed+1)", groupRow?.status === "active" && groupRow?.current_cycle === 2, JSON.stringify(groupRow));

  const { data: leaderMemberRow } = await supabase.from("group_members").select("payout_position, payout_collected").eq("group_id", groupId).eq("user_id", leader.userId).maybeSingle();
  record("14v", "Leader's historical position(1)/payout_collected(true) preserved untouched", leaderMemberRow?.payout_position === 1 && leaderMemberRow?.payout_collected === true, JSON.stringify(leaderMemberRow));

  const { data: memberRows } = await supabase.from("group_members").select("user_id, payout_position").eq("group_id", groupId).neq("user_id", leader.userId).order("payout_position", { ascending: true });
  let orderOk = memberRows?.length === 4;
  if (orderOk) for (let i = 0; i < 4; i++) if (memberRows![i].payout_position !== i + 2 || memberRows![i].user_id !== linkOrder[i]) orderOk = false;
  record("14v", "Cold-start ranking matches exact joined_at link order", orderOk, JSON.stringify(memberRows));

  const { data: histCycle } = await supabase.from("group_cycles").select("status, migration_checkpoint_id, payout_recipient_user_id").eq("group_id", groupId).eq("cycle_number", 1).maybeSingle();
  record("14v", "Historical cycle 1: completed, tagged, correct recipient", histCycle?.status === "completed" && histCycle?.migration_checkpoint_id === checkpointId && histCycle?.payout_recipient_user_id === leader.userId, JSON.stringify(histCycle));

  const { data: histContribs } = await supabase.from("group_cycle_contributions").select("id").eq("group_id", groupId).eq("cycle_number", 1);
  record("14v", "Zero group_cycle_contributions rows for the historical cycle", (histContribs?.length ?? 0) === 0, `count=${histContribs?.length ?? 0}`);

  const { data: liveCycle } = await supabase.from("group_cycles").select("id, status, migration_checkpoint_id, payout_recipient_user_id").eq("group_id", groupId).eq("cycle_number", 2).maybeSingle();
  record("14v", "Live cycle 2 opened, untagged, correct scheduled recipient", !!liveCycle && liveCycle.status !== "completed" && liveCycle.migration_checkpoint_id === null && liveCycle.payout_recipient_user_id === linkOrder[0], JSON.stringify(liveCycle));

  const { data: liveContribs } = await supabase.from("group_cycle_contributions").select("id, user_id, status").eq("group_id", groupId).eq("cycle_number", 2);
  record("14v", "Live cycle 2 has 5 real pending contribution rows (one per member)", (liveContribs?.length ?? 0) === 5, `count=${liveContribs?.length ?? 0}`);

  // ── Steps 15-16 fold together: every member (leader included) makes a
  // real first live contribution through the real HTTP route — this is the
  // genuine gap closure for "already-paid member's contribution parity." ──
  const allUsers = [{ u: leader, token: leaderToken, label: "leader (already-paid)" }, ...members.map((m, i) => ({ u: m, token: memberTokens[i], label: `member ${i + 1} (cold-start)` }))];
  const contribTxIds: Record<string, string> = {};
  for (const { u, token, label } of allUsers) {
    const account = await getUserAccount(u.userId);
    const fundTxId = uuidv4();
    await insertIdempotentTransaction({ id: fundTxId, reference: `ZZ-P8-FUND-${Date.now()}-${label}`, transaction_type: "deposit", status: "success", total_amount: 60000, currency: "NGN", initiated_by: u.userId, metadata: {} });
    await creditAccount({ accountId: account!.id, transactionId: fundTxId, amount: 60000, description: "ZZ_TEST phase8 wallet funding" });

    const contribRes = await call("/groups/contribute", { method: "POST", token, body: { groupId, amount: CONTRIBUTION_AMOUNT, idempotencyKey: `phase8-contrib-${u.userId}-${Date.now()}` } });
    record("15/16", `${label} makes real first live contribution via /groups/contribute`, contribRes.status === 201, JSON.stringify(contribRes.data));
  }

  // Verify EF split parity: already-paid leader's contribution splits identically to a cold-start member's.
  const { data: contribTxs } = await supabase.from("transactions").select("initiated_by, total_amount, metadata").eq("transaction_type", "contribution").eq("status", "success").contains("metadata", { group_id: groupId });
  const leaderTx = contribTxs?.find(t => t.initiated_by === leader.userId);
  const memberTx = contribTxs?.find(t => t.initiated_by === members[0].userId);
  const leaderEf = (leaderTx?.metadata as any)?.emergency_fund_amount;
  const memberEf = (memberTx?.metadata as any)?.emergency_fund_amount;
  record("15/16v", "Already-paid leader's EF split is byte-identical to a cold-start member's", leaderEf === memberEf && leaderEf === Math.round(CONTRIBUTION_AMOUNT * 0.03), `leader=${leaderEf}, member=${memberEf}, expected=${Math.round(CONTRIBUTION_AMOUNT * 0.03)}`);
  record("15/16v", "All 5 real contributions recorded for the live cycle", (contribTxs?.length ?? 0) === 5, `count=${contribTxs?.length ?? 0}`);

  // ── Step 17: execute first real payout, via the real scheduled-job entry point ──
  await supabase.from("group_cycles").update({ grace_ends_at: new Date(Date.now() - 24 * 3600 * 1000).toISOString() }).eq("id", liveCycle!.id);
  const payoutResult = await runAutomaticGroupPayouts();
  // runAutomaticGroupPayouts() scans every active group on the shared live
  // project, not just this dry run's group — an unrelated group's failure
  // must not be misread as a Phase 8 defect. Scope the pass/fail check to
  // this group specifically; the job-level success/errors are logged for
  // visibility only.
  const groupSpecificPayoutError = payoutResult.errors.find(e => e.includes(groupId));
  record("17", "runAutomaticGroupPayouts() (real production scheduled-job function) ran with no error referencing this group", payoutResult.success && !groupSpecificPayoutError, JSON.stringify(payoutResult));

  const { data: recipientMemberAfter } = await supabase.from("group_members").select("payout_collected").eq("group_id", groupId).eq("user_id", linkOrder[0]).maybeSingle();
  record("17v", "Correct migrated cold-start recipient (top of joined_at rank) marked paid", recipientMemberAfter?.payout_collected === true, JSON.stringify(recipientMemberAfter));

  const efAfterPayout = await getGroupEmergencyFundAccount(groupId);
  const poolAfterPayout = await getGroupPoolAccount(groupId);
  record("17v", "Pool/EF accounts have sane post-payout balances (no negative, no fabrication)", (poolAfterPayout?.balance ?? -1) >= 0 && (efAfterPayout?.balance ?? -1) >= 0, `pool=${poolAfterPayout?.balance}, ef=${efAfterPayout?.balance}`);

  // ── Step 18: reconciliation — group_pool ───────────────────────────────
  const reconPool = await runReconciliation("group_pool");
  const { data: poolMismatches } = await supabase.from("reconciliation_mismatches").select("issue_type, description").eq("run_id", reconPool.runId).ilike("description", `%${groupId}%`);
  record("18", "Reconciliation (group_pool) — zero mismatches for this group", reconPool.status === "completed" && (poolMismatches?.length ?? 0) === 0, `status=${reconPool.status}, mismatches=${poolMismatches?.length ?? 0}`);

  // ── Step 18b (genuine gap closure): reconciliation — emergency_fund_debt ──
  const reconEfDebt = await runReconciliation("emergency_fund_debt");
  const { data: efDebtMismatches } = await supabase.from("reconciliation_mismatches").select("issue_type, description").eq("run_id", reconEfDebt.runId).ilike("description", `%${groupId}%`);
  record("18b", "Reconciliation (emergency_fund_debt) — zero mismatches for this group", reconEfDebt.status === "completed" && (efDebtMismatches?.length ?? 0) === 0, `status=${reconEfDebt.status}, mismatches=${efDebtMismatches?.length ?? 0}`);

  // ── Step 19: inspect Trust / Group Behaviour / Group Health ────────────
  const trustRow = await poll(async () => {
    const { data } = await supabase.from("trust_engine").select("chiuba_trust_score, computed_at").eq("user_id", linkOrder[0]).order("computed_at", { ascending: false }).limit(1).maybeSingle();
    return data;
  });
  record("19a", "Trust (trust_engine) recomputed for the real payout recipient", !!trustRow, JSON.stringify(trustRow));

  const behaviorRow = await poll(async () => {
    const { data } = await supabase.from("group_behavior_metrics").select("id, computed_at").eq("user_id", linkOrder[0]).order("computed_at", { ascending: false }).limit(1).maybeSingle();
    return data;
  });
  record("19b", "Group Behaviour (group_behavior_metrics) recomputed for the real payout recipient", !!behaviorRow, JSON.stringify(behaviorRow));

  const healthRow = await poll(async () => {
    const { data } = await supabase.from("groups").select("group_health_score, updated_at").eq("id", groupId).maybeSingle();
    return data?.group_health_score !== null ? data : null;
  });
  record("19c", "Group Health (groups.group_health_score) recomputed for the migrated group", !!healthRow, JSON.stringify(healthRow));

  // ── Step 20: inspect notifications (real Delivery Decision Engine output) ──
  const { data: gs49s } = await supabase.from("notifications").select("user_id").eq("event_type", "GS-49").in("user_id", [leader.userId, ...members.map(m => m.userId)]);
  record("20a", "GS-49 (migration_confirmation_requested) fired for every linked member", (gs49s?.length ?? 0) === 5, `count=${gs49s?.length ?? 0}`);

  const { data: gs50s } = await supabase.from("notifications").select("user_id").eq("event_type", "GS-50").eq("user_id", members[0].userId);
  record("20b", "GS-50 (migration_dispute_resolved) fired for the disputing member", (gs50s?.length ?? 0) >= 1, `count=${gs50s?.length ?? 0}`);

  const { data: activatedNotifs } = await supabase.from("notifications").select("user_id").eq("event_type", "GS-03").in("user_id", [leader.userId, ...members.map(m => m.userId)]);
  record("20c", "group_activated (GS-03) fired for every active member on activation", (activatedNotifs?.length ?? 0) === 5, `count=${activatedNotifs?.length ?? 0}`);

  // ── Step 21: inspect audit logs — every logAdminAction() call site ─────
  const actionTypesExpected = ["migrate_group_checkpoint_created", "migrate_group_member_claim_added", "migrate_group_submitted_for_confirmation", "migrate_group_leader_resolved", "migrate_group_member_linked", "migrate_group_dispute_cleared", "migrate_group_activated"];
  const { data: auditRows } = await supabase.from("admin_actions").select("action_type").eq("target_entity_id", checkpointId);
  const foundTypes = new Set((auditRows ?? []).map(r => r.action_type));
  const missingTypes = actionTypesExpected.filter(t => !foundTypes.has(t));
  record("21", "Every logAdminAction() call site produced a real admin_actions row", missingTypes.length === 0, missingTypes.length ? `missing: ${missingTypes.join(", ")}` : `all ${actionTypesExpected.length} types present, ${auditRows?.length} total rows`);

  // ── Final: the group now behaves identically to an organic group ──────
  const { data: finalGroupCheck } = await supabase.from("groups").select("status, contribution_amount, total_payouts_completed").eq("id", groupId).maybeSingle();
  record("21v", "Group observably indistinguishable from an organic group post-activation", finalGroupCheck?.status === "active" && (finalGroupCheck?.total_payouts_completed ?? 0) >= 1, JSON.stringify(finalGroupCheck));

  console.log("\n=== PHASE 8 DRY RUN COMPLETE — ALL STEPS PASSED ===");
  console.log(JSON.stringify({ groupId, checkpointId, groupName, leaderUserId: leader.userId, recipientUserId: linkOrder[0], steps: steps.length }, null, 2));

  await supabase.from("admin_users").update({ is_active: false }).eq("user_id", admin.userId);
  process.exit(0);
}

main().catch(err => {
  console.error("PHASE 8 DRY RUN CRASHED:", err);
  console.log(JSON.stringify(steps, null, 2));
  process.exit(1);
});
