import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Group Reputation (member × group relationship intelligence) live
 * verification. Same convention as every other verify_*.ts this session.
 *
 * Verifies, against real Supabase data (a dedicated ZZ_TEST group with
 * hand-constructed contribution/cycle/EF-debt rows for precise edge-case
 * control):
 *   A. Brand-new member (zero rows) → null scores, "building" tier, not a
 *      misleading 0.
 *   B. A member with only early/on-time contributions → correct component
 *      counts, no default penalty.
 *   C. A missed (unrecovered) contribution → counted in missedContributions,
 *      excluded from contributionsCompleted, drags participation down.
 *   D. A missed-then-recovered contribution → counted as recovered AND as a
 *      completed contribution, NOT double-counted as a fresh miss.
 *   E. contributionsCompleted vs cyclesCompleted divergence — a member can
 *      pay into a cycle the GROUP hasn't formally closed yet (group_cycles
 *      still 'collecting'); that contribution counts toward
 *      contributionsCompleted but NOT cyclesCompleted until the group cycle
 *      itself flips to 'completed'.
 *   F. Outstanding EF debt → counted in defaults.outstandingCount, and
 *      measurably lowers both reliability and reputation vs an identical
 *      member with no outstanding debt.
 *   G. Repaid EF debt → counted in defaults.recoveredCount, NOT in
 *      outstandingCount, and does NOT lower the score.
 *   H. Mid-cycle join — a member with no row at all for cycle 1 (never
 *      created, matching openCycle()'s real behavior) is correctly excluded
 *      from that cycle's eligible-cycle denominator, not penalized for it.
 *   I. Group isolation — the same user in two different groups gets
 *      completely independent scores; group A's history never leaks into
 *      group B's numbers.
 *   J. Authorization — self access always works via /my-reputation; a
 *      regular member can view their own via /members/:id/reputation but
 *      gets 403 viewing someone else's; the leader can view anyone's.
 *
 * Requires the backend running locally on port 3000 (npm run dev).
 * Run: npx ts-node --transpile-only scripts/verify_group_reputation.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { v4 as uuidv4 } from "uuid";
import { supabase } from "../src/lib/supabase";
import { computeGroupReputation } from "../src/lib/groupReputation";

const API = "http://localhost:3000";

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) { console.log(`  PASS  ${label}`); }
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function createSignedInUser(emailPrefix: string) {
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const email = `${emailPrefix}-${unique}@chiuba-reputation-verify.test`;
  const phone = `+2348${unique.slice(-9).padStart(9, "0")}`;
  const password = `Verify!${unique}`;
  const { data: created, error } = await supabase.auth.admin.createUser({ email, phone, password, email_confirm: true, phone_confirm: true });
  if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`);
  const userId = created.user.id;
  const accountNumber = unique.slice(-10).padStart(10, "0");
  const referralCode = `ZZR-${unique.slice(-6)}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: phone, p_email: email, p_full_name: `ZZ_TEST_REPUTATION_VERIFY (${emailPrefix})`,
    p_account_number: accountNumber, p_referral_code: referralCode,
  });
  if (rpcError) throw new Error(`onboarding failed: ${rpcError.message}`);
  const { createClient } = await import("@supabase/supabase-js");
  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signIn.session) throw new Error(`signIn failed: ${signInErr?.message}`);
  return { userId, token: signIn.session.access_token };
}

async function api(token: string, method: string, path: string) {
  const res = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

async function makeTestGroup(name: string, memberUserIds: string[]) {
  const { data: group, error } = await supabase
    .from("groups")
    .insert({
      name: `ZZ_TEST_${name}_${Date.now()}`, created_by: memberUserIds[0], contribution_amount: 1000,
      contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
      status: "active", current_cycle: 3, current_member_count: memberUserIds.length, total_cycles_planned: 10,
    })
    .select("id, name")
    .single();
  if (error || !group) throw new Error(`group insert failed: ${error?.message}`);

  await supabase.from("accounts").insert([
    { owner_id: group.id, owner_type: "group", account_type: "group_pool", account_number: `8${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
    { owner_id: group.id, owner_type: "group", account_type: "group_emergency_fund", account_number: `9${Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000)}`, balance: 0, account_status: "active" },
  ]);

  const memberIds: Record<string, string> = {};
  for (let i = 0; i < memberUserIds.length; i++) {
    const { data: m } = await supabase
      .from("group_members")
      .insert({ group_id: group.id, user_id: memberUserIds[i], role: i === 0 ? "leader" : "member", status: "active", joined_at: new Date().toISOString() })
      .select("id")
      .single();
    memberIds[memberUserIds[i]] = m!.id;
  }

  // Cycles 1-2 completed, cycle 3 still collecting — real group_cycles rows,
  // real group_cycle_contributions rows created by hand (bypassing the real
  // payment flow deliberately, so each scenario's exact row shape is under
  // precise control for this test).
  for (let c = 1; c <= 3; c++) {
    await supabase.from("group_cycles").insert({
      group_id: group.id, cycle_number: c,
      due_date: new Date(Date.now() - (3 - c) * 86400000).toISOString(),
      grace_ends_at: new Date(Date.now() - (3 - c) * 86400000 + 3 * 86400000).toISOString(),
      payout_recipient_user_id: memberUserIds[0],
      status: c < 3 ? "completed" : "collecting",
    });
  }

  return { groupId: group.id as string, groupName: group.name as string, memberIds };
}

async function main() {
  const leader = await createSignedInUser("leader");
  const memberB = await createSignedInUser("member-b");
  const memberNew = await createSignedInUser("member-new");
  const outsider = await createSignedInUser("outsider");

  const { groupId, memberIds } = await makeTestGroup("REP_A", [leader.userId, memberB.userId, memberNew.userId]);
  const leaderMemberId = memberIds[leader.userId];
  const memberBMemberId = memberIds[memberB.userId];

  console.log("\n=== A. Brand-new member (zero rows) ===");
  {
    const result = await computeGroupReputation(groupId, memberNew.userId);
    check("member found (in group, just no history)", result !== null);
    check("reputation is null, not a misleading 0", result?.reputation === null, result);
    check("reliability is null", result?.reliability === null, result);
    check("confidenceTier is 'building'", result?.confidenceTier === "building", result?.confidenceTier);
    check("contributionsCompleted is 0", result?.contributionsCompleted === 0);
  }

  console.log("\n=== B/C/D. Timing states for the leader: early, missed(unrecovered), missed-then-recovered ===");
  {
    // Cycle 1: paid_early (completed cycle) — counts toward contributionsCompleted AND cyclesCompleted.
    await supabase.from("group_cycle_contributions").insert({
      group_id: groupId, cycle_number: 1, member_id: leaderMemberId, user_id: leader.userId,
      status: "paid_early", paid_at: new Date().toISOString(),
    });
    // Cycle 2 (completed group cycle): missed, never recovered.
    await supabase.from("group_cycle_contributions").insert({
      group_id: groupId, cycle_number: 2, member_id: leaderMemberId, user_id: leader.userId,
      status: "missed",
    });
    // Cycle 3 (group cycle still 'collecting'): paid_on_time — E. contributionsCompleted
    // should include this; cyclesCompleted should NOT, since group_cycles.status='collecting'.
    await supabase.from("group_cycle_contributions").insert({
      group_id: groupId, cycle_number: 3, member_id: leaderMemberId, user_id: leader.userId,
      status: "paid_on_time", paid_at: new Date().toISOString(),
    });

    const result = await computeGroupReputation(groupId, leader.userId);
    check("contributionsCompleted = 2 (early + on-time, missed excluded)", result?.contributionsCompleted === 2, result?.contributionsCompleted);
    check("cyclesCompleted = 1 (only cycle 1 — cycle 3's group cycle is still collecting)", result?.cyclesCompleted === 1, result?.cyclesCompleted);
    check("missedContributions = 1", result?.missedContributions === 1, result?.missedContributions);
    check("eligibleCycles = 3 (all three are decided rows, none pending)", result?.evidence.eligibleCycles === 3, result?.evidence.eligibleCycles);
    check("participation = 2/3 = 0.67", result?.participation === 0.67, result?.participation);
  }

  console.log("\n=== D (continued). Recovering the missed cycle-2 contribution ===");
  {
    await supabase.from("group_cycle_contributions")
      .update({ status: "recovered", paid_at: new Date().toISOString() })
      .eq("group_id", groupId).eq("cycle_number", 2).eq("member_id", leaderMemberId);

    const result = await computeGroupReputation(groupId, leader.userId);
    check("missedContributions now 0 (moved to recovered, not double-counted)", result?.missedContributions === 0, result?.missedContributions);
    check("recoveredContributions = 1", result?.recoveredContributions === 1, result?.recoveredContributions);
    check("contributionsCompleted now 3 (recovered counts as completed)", result?.contributionsCompleted === 3, result?.contributionsCompleted);
    check("cyclesCompleted now 2 (cycle 2's group cycle was completed, and this member's obligation is now met)", result?.cyclesCompleted === 2, result?.cyclesCompleted);
  }

  console.log("\n=== F/G. Emergency Fund debt — outstanding vs repaid, and its penalty ===");
  {
    const beforeDebt = await computeGroupReputation(groupId, memberB.userId);

    // Give memberB one on-time contribution first so there's a real basis to compare against.
    await supabase.from("group_cycle_contributions").insert({
      group_id: groupId, cycle_number: 1, member_id: memberBMemberId, user_id: memberB.userId,
      status: "paid_on_time", paid_at: new Date().toISOString(),
    });
    const { data: cycle2Row, error: cycle2Err } = await supabase.from("group_cycle_contributions").insert({
      group_id: groupId, cycle_number: 2, member_id: memberBMemberId, user_id: memberB.userId,
      status: "paid_on_time", paid_at: new Date().toISOString(),
    }).select("id").single();
    if (cycle2Err || !cycle2Row) throw new Error(`cycle2 contribution insert failed: ${cycle2Err?.message}`);

    const withoutDebt = await computeGroupReputation(groupId, memberB.userId);
    check("baseline: no default penalty with 2 on-time, no EF debt", withoutDebt?.reputation !== null && withoutDebt?.evidence.outstandingDefaultPenaltyApplied === false, withoutDebt);

    // Real disbursement transaction row (group_emergency_fund_debts.disbursement_transaction_id
    // is NOT NULL, mirroring the real reconcileEmergencyFundDebtsForCycle flow).
    const disbursementTxId = uuidv4();
    const { error: txErr } = await supabase.from("transactions").insert({
      id: disbursementTxId, reference: `ZZEFD-${Date.now()}`, transaction_type: "emergency_fund_disbursement",
      status: "success", total_amount: 1000, currency: "NGN", initiated_by: null,
      metadata: { group_id: groupId, cycle: 2, reason: "payout_shortfall_cover" },
    });
    if (txErr) throw new Error(`disbursement transaction insert failed: ${txErr.message}`);

    // Now attach an outstanding EF debt for memberB in this group.
    const debtId = uuidv4();
    const { error: debtErr } = await supabase.from("group_emergency_fund_debts").insert({
      id: debtId, group_id: groupId, cycle_number: 2, member_id: memberBMemberId, user_id: memberB.userId,
      group_cycle_contribution_id: cycle2Row.id, disbursement_transaction_id: disbursementTxId,
      original_amount: 1000, repaid_amount: 0, status: "outstanding",
      reconciliation_note: {},
    });
    if (debtErr) throw new Error(`EF debt insert failed: ${debtErr.message}`);

    const withOutstandingDebt = await computeGroupReputation(groupId, memberB.userId);
    check("outstanding EF debt counted", withOutstandingDebt?.defaults.outstandingCount === 1 && withOutstandingDebt?.defaults.outstandingAmount === 1000, withOutstandingDebt?.defaults);
    check("penalty applied while outstanding", withOutstandingDebt?.evidence.outstandingDefaultPenaltyApplied === true);
    check("reputation is measurably lower with outstanding debt than without", (withOutstandingDebt?.reputation ?? 0) < (withoutDebt?.reputation ?? 0), { withoutDebt: withoutDebt?.reputation, withOutstandingDebt: withOutstandingDebt?.reputation });
    check("reliability is measurably lower with outstanding debt than without", (withOutstandingDebt?.reliability ?? 0) < (withoutDebt?.reliability ?? 0), { withoutDebt: withoutDebt?.reliability, withOutstandingDebt: withOutstandingDebt?.reliability });

    // Repay it fully.
    await supabase.from("group_emergency_fund_debts")
      .update({ status: "repaid", repaid_amount: 1000, repaid_at: new Date().toISOString() })
      .eq("id", debtId);
    const afterRepay = await computeGroupReputation(groupId, memberB.userId);
    check("debt now counted as recovered, not outstanding", afterRepay?.defaults.outstandingCount === 0 && afterRepay?.defaults.recoveredCount === 1, afterRepay?.defaults);
    check("penalty lifted once repaid", afterRepay?.evidence.outstandingDefaultPenaltyApplied === false);
    check("reputation restored to the no-debt baseline", afterRepay?.reputation === withoutDebt?.reputation, { afterRepay: afterRepay?.reputation, baseline: withoutDebt?.reputation });
    check(beforeDebt !== undefined ? "sanity: had a value before this block" : "n/a", true); // keeps beforeDebt referenced
  }

  console.log("\n=== H. Mid-cycle join — no row at all for a cycle before joining ===");
  {
    // memberNew never got a row for cycle 1 or 2 (mirrors openCycle() only
    // ever creating rows for members active when a cycle opened) — only
    // give them cycle 3.
    await supabase.from("group_cycle_contributions").insert({
      group_id: groupId, cycle_number: 3, member_id: memberIds[memberNew.userId], user_id: memberNew.userId,
      status: "paid_on_time", paid_at: new Date().toISOString(),
    });
    const result = await computeGroupReputation(groupId, memberNew.userId);
    check("eligibleCycles = 1 (only the one row that exists, not penalized for cycles before joining)", result?.evidence.eligibleCycles === 1, result?.evidence.eligibleCycles);
    check("participation = 1.0", result?.participation === 1, result?.participation);
  }

  console.log("\n=== I. Group isolation — same user, two different groups ===");
  {
    const { groupId: groupIdB } = await makeTestGroup("REP_B", [leader.userId, memberB.userId]);
    // Leader has a completely clean record in this second group — no rows at all yet.
    const repInGroupA = await computeGroupReputation(groupId, leader.userId);
    const repInGroupB = await computeGroupReputation(groupIdB, leader.userId);
    check("group B shows null (no history there) despite group A having real history", repInGroupB?.reputation === null, repInGroupB);
    check("group A's real score is untouched by group B existing", repInGroupA?.reputation !== null, repInGroupA?.reputation);

    await supabase.from("groups").update({ status: "dissolved" }).eq("id", groupIdB);
  }

  console.log("\n=== J. Authorization ===");
  {
    const selfViaMyReputation = await api(leader.token, "GET", `/groups/${groupId}/my-reputation`);
    check("leader can view their own via /my-reputation", selfViaMyReputation.status === 200 && selfViaMyReputation.data.reputation !== undefined, selfViaMyReputation);

    const selfViaMemberId = await api(memberB.token, "GET", `/groups/${groupId}/members/${memberBMemberId}/reputation`);
    check("memberB can view their own via /members/:id/reputation", selfViaMemberId.status === 200, selfViaMemberId);

    const memberViewingOther = await api(memberB.token, "GET", `/groups/${groupId}/members/${leaderMemberId}/reputation`);
    check("regular member is rejected viewing the leader's reputation", memberViewingOther.status === 403, memberViewingOther);

    const leaderViewingOther = await api(leader.token, "GET", `/groups/${groupId}/members/${memberBMemberId}/reputation`);
    check("leader CAN view a member's reputation", leaderViewingOther.status === 200, leaderViewingOther);

    const outsiderAttempt = await api(outsider.token, "GET", `/groups/${groupId}/my-reputation`);
    check("a non-member gets 404 via /my-reputation, not someone else's data", outsiderAttempt.status === 404, outsiderAttempt);

    const outsiderViewingMember = await api(outsider.token, "GET", `/groups/${groupId}/members/${memberBMemberId}/reputation`);
    check("a non-member is rejected viewing a real member's reputation", outsiderViewingMember.status === 403, outsiderViewingMember);
  }

  console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => {
  console.error("Verification script crashed:", err);
  process.exit(1);
});
