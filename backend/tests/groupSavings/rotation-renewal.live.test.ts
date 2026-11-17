import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { insertAccountsFixture } from "../helpers/financialFixtures";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount } from "../../src/lib/groupAccounts";
import { creditAccount, creditAccountsSplit } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { generateCycleSchedule, openCycle, openCycleOrThrow } from "../../src/lib/groupCycles";
import { runAutomaticGroupPayouts, finalizeRotationIfComplete } from "../../src/lib/payoutEngine";
import { rankPayoutOrder } from "../../src/lib/rules";
import { renewGroup } from "../../src/lib/groupRenewal";
import { admitPendingMember } from "../../src/lib/groupAdmission";
import { getRotationInfo } from "../../src/lib/groupRotation";
import { markRotationActive } from "../../src/lib/groupRotationHistory";
import { loadRotationVerdict } from "../../src/lib/rotationEvidence";
import { getGroupHealthKPIs } from "../../src/lib/analytics";

// LIVE rotation lifecycle on a REAL PostgreSQL engine (real ledger functions, constraints and unique keys; guarded by
// tests/setup.live.ts so it can only run against a local address or an approved test project, never Chiuba-dev).
// A small group (5 members) goes through a real first rotation, completes only on genuine ledger-backed evidence, renews,
// is re-confirmed and activated through the real admission function, and completes a second rotation; with forged,
// duplicated and simultaneous attempts in between. Money here is test money in a throwaway database.

const AMOUNT = 1000;
const N = 5;                                                                    // the live database requires 5 to 10 members (groups_valid_member_range)
const EF_RATE = 0.03;
const created = { groups: [] as string[] };

async function newGroup(members: TestUser[], name: string) {
  const { data: group, error } = await supabase.from("groups").insert({
    name: `ZZ_TEST_${name}_${Date.now()}`, created_by: members[0].userId, contribution_amount: AMOUNT, contribution_frequency: "weekly",
    start_date: new Date().toISOString().slice(0, 10), status: "active", current_cycle: 1, current_member_count: N, max_members: N, total_cycles_planned: N,
  }).select("id").single();
  if (error || !group) throw new Error(`group: ${error?.message}`);
  created.groups.push(group.id);
  const acc = await insertAccountsFixture([
    { owner_id: group.id, owner_type: "group", account_type: "group_pool", account_number: `8${Math.floor(Math.random() * 9e9 + 1e9)}`, balance: 0, account_status: "active" },
    { owner_id: group.id, owner_type: "group", account_type: "group_emergency_fund", account_number: `9${Math.floor(Math.random() * 9e9 + 1e9)}`, balance: 0, account_status: "active" },
  ]);
  if (acc.error) throw new Error(`accounts: ${acc.error.message}`);
  for (let i = 0; i < members.length; i++) {
    const r = await supabase.from("group_members").insert({ group_id: group.id, user_id: members[i].userId, role: i === 0 ? "leader" : "member", status: "active", joined_at: new Date(Date.now() - (N - i) * 1000).toISOString() });
    if (r.error) throw new Error(`member: ${r.error.message}`);
  }
  const pool = (await getGroupPoolAccount(group.id))!, ef = (await getGroupEmergencyFundAccount(group.id))!;
  const seed = uuidv4();   // a realistic pre-existing Emergency Fund reserve, as the lifecycle simulation does, so a 3% skim shortfall is covered
  await insertIdempotentTransaction({ id: seed, reference: `REF-${Date.now()}-EFSEED`, transaction_type: "deposit", status: "success", total_amount: 10_000, currency: "NGN", initiated_by: members[0].userId });
  await creditAccount({ accountId: ef.id, transactionId: seed, amount: 10_000, description: "ZZ EF reserve" });
  return { groupId: group.id as string, poolId: pool.id as string, efId: ef.id as string };
}

/** Activate a first rotation (or a renewed one) the way POST /:groupId/activate does, with due dates in the past so cycles are payable now. */
async function activate(groupId: string, startCycle: number) {
  const rankedOrder = await rankPayoutOrder(groupId);
  expect(rankedOrder).toHaveLength(N);
  const backdated = new Date(Date.now() - (N + 2) * 7 * 86400_000);
  const activatedAt = new Date().toISOString();                                  // the real activation moment (the evidence window starts here)
  if (startCycle > 1) {
    const claimed = await supabase.from("groups").update({ status: "active", cycle_started_at: activatedAt, current_cycle: startCycle }).eq("id", groupId).eq("status", "forming").select("id");
    expect(claimed.data).toHaveLength(1);
  }
  for (const r of rankedOrder) await supabase.from("group_members").update({ payout_position: r.position, position_assigned_at: activatedAt }).eq("id", r.memberId);
  await generateCycleSchedule({ groupId, cycleStartedAt: backdated, frequency: "weekly", totalCyclesPlanned: N, rankedOrder, cycleOffset: startCycle - 1 });
  if (startCycle === 1) await openCycle(groupId, 1); else { await openCycleOrThrow(groupId, startCycle); await markRotationActive(groupId, await getRotationInfo(groupId), N, activatedAt); }
}

async function contribute(userId: string, groupId: string, poolId: string, efId: string, cycle: number) {
  const account = (await getUserAccount(userId))!;
  const fund = uuidv4();
  await insertIdempotentTransaction({ id: fund, reference: `REF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, transaction_type: "deposit", status: "success", total_amount: AMOUNT, currency: "NGN", initiated_by: userId });
  await creditAccount({ accountId: account.id, transactionId: fund, amount: AMOUNT, description: "ZZ wallet funding" });
  const ef = Math.round(AMOUNT * EF_RATE), tx = uuidv4();
  await insertIdempotentTransaction({ id: tx, reference: `REF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, transaction_type: "contribution", status: "pending", total_amount: AMOUNT, currency: "NGN", initiated_by: userId, metadata: { group_id: groupId, emergency_fund_amount: ef, cycle } });   // first-debit guard: money moves under a PENDING transaction, which is marked successful after the movement is posted
  await creditAccountsSplit({ senderAccountId: account.id, poolAccountId: poolId, emergencyFundAccountId: efId, transactionId: tx, totalAmount: AMOUNT, poolAmount: AMOUNT - ef, emergencyFundAmount: ef, description: "ZZ contribution" });
  await supabase.from("transactions").update({ status: "success" }).eq("id", tx).eq("status", "pending");
  const m = (await supabase.from("group_members").select("id, total_contributions_made, total_amount_contributed, consecutive_on_time, emergency_fund_contributed").eq("group_id", groupId).eq("user_id", userId).single()).data!;
  await supabase.from("group_members").update({ total_contributions_made: (m.total_contributions_made ?? 0) + 1, total_amount_contributed: (m.total_amount_contributed ?? 0) + AMOUNT, consecutive_on_time: (m.consecutive_on_time ?? 0) + 1, emergency_fund_contributed: (m.emergency_fund_contributed ?? 0) + ef }).eq("id", m.id);
  await supabase.from("group_cycle_contributions").update({ status: "paid_on_time", paid_at: new Date().toISOString(), transaction_id: tx }).eq("group_id", groupId).eq("cycle_number", cycle).eq("member_id", m.id);
}

/** Every member pays the current cycle, then the real scheduled payout job runs; repeated until the cycle range is done. */
async function runCycles(g: { groupId: string; poolId: string; efId: string }, members: TestUser[], first: number, last: number) {
  for (let cycle = first; cycle <= last; cycle++) {
    for (const u of members) await contribute(u.userId, g.groupId, g.poolId, g.efId, cycle);
    for (let attempt = 0; attempt < 3; attempt++) {
      await runAutomaticGroupPayouts({ groupIds: [g.groupId] });
      const { data } = await supabase.from("group_cycles").select("status").eq("group_id", g.groupId).eq("cycle_number", cycle).single();
      if (data?.status === "completed") break;
    }
  }
}

const payoutTxs = async (groupId: string) => (await supabase.from("transactions").select("id, status, metadata").eq("transaction_type", "payout").contains("metadata", { group_id: groupId })).data ?? [];
const ledgerCount = async () => (await supabase.from("ledger_entries").select("id", { count: "exact", head: true })).count ?? 0;
const grp = async (id: string) => (await supabase.from("groups").select("*").eq("id", id).single()).data!;

describe("rotation lifecycle on a real database", () => {
  let A: { groupId: string; poolId: string; efId: string }; let membersA: TestUser[];
  let B: { groupId: string; poolId: string; efId: string }; let membersB: TestUser[];

  beforeAll(async () => {
    membersA = []; for (let i = 0; i < N; i++) membersA.push(await createTestUser(`rotA-${Date.now()}-${i}`, { withPhone: true }));
    membersB = []; for (let i = 0; i < N; i++) membersB.push(await createTestUser(`rotB-${Date.now()}-${i}`, { withPhone: true }));
    A = await newGroup(membersA, "ROT_A"); B = await newGroup(membersB, "ROT_B");
  }, 300_000);

  afterAll(async () => { /* the database is a throwaway; ledger rows are immutable by design and are not deleted */ });

  // ── Group B: evidence that is not genuine must never complete a rotation ───────────────────────────────────────────────
  it("a rotation does not complete on a payout that is marked successful but has no ledger entries", async () => {
    await activate(B.groupId, 1);
    await runCycles(B, membersB, 1, N - 1);                                      // three genuine turns
    const cycles = (await supabase.from("group_cycles").select("cycle_number, payout_recipient_user_id, id").eq("group_id", B.groupId).order("cycle_number")).data!;
    const last = cycles[N - 1];
    // Forge the final turn: a "successful" payout transaction to the last recipient, with NO ledger movement behind it.
    const forged = uuidv4();
    await insertIdempotentTransaction({ id: forged, reference: `REF-FORGED-${Date.now()}`, transaction_type: "payout", status: "success", total_amount: AMOUNT * N, currency: "NGN", initiated_by: last.payout_recipient_user_id as string,
      metadata: { group_id: B.groupId, recipient_user_id: last.payout_recipient_user_id, pool_account_id: B.poolId } });
    await supabase.from("group_cycles").update({ status: "completed" }).eq("id", last.id);
    await supabase.from("group_members").update({ payout_collected: true }).eq("group_id", B.groupId).eq("user_id", last.payout_recipient_user_id as string);
    await supabase.from("groups").update({ current_cycle: N }).eq("id", B.groupId);

    const before = await ledgerCount();
    const r = await finalizeRotationIfComplete(B.groupId, null);
    expect(r.status).toBe("not_complete");
    expect((r.problems ?? []).join(" | ")).toMatch(/not backed by the ledger/);
    expect((await grp(B.groupId)).status).toBe("active");                          // still active, nothing credited
    expect((await supabase.from("group_rotations").select("id").eq("group_id", B.groupId)).data).toHaveLength(0);
    expect((await supabase.from("group_milestones").select("id").eq("group_id", B.groupId).eq("milestone_type", "group_completed")).data).toHaveLength(0);
    expect(await ledgerCount()).toBe(before);                                       // and no money moved
    expect((await supabase.from("group_members").select("status").eq("group_id", B.groupId)).data!.every(m => m.status === "active")).toBe(true);
  }, 600_000);

  it("a group that is not complete cannot be renewed, and renewal changes nothing", async () => {
    const before = JSON.stringify([(await grp(B.groupId)).status, (await supabase.from("group_members").select("id, status, role").eq("group_id", B.groupId).order("id")).data]);
    const r = await renewGroup({ groupId: B.groupId, leaderUserId: membersB[0].userId });
    expect(r.ok).toBe(false);
    expect(JSON.stringify([(await grp(B.groupId)).status, (await supabase.from("group_members").select("id, status, role").eq("group_id", B.groupId).order("id")).data])).toBe(before);
    expect((await supabase.from("group_rotations").select("id").eq("group_id", B.groupId)).data).toHaveLength(0);
  }, 120_000);

  // ── Group A: a genuine rotation ───────────────────────────────────────────────────────────────────────────────────────
  it("a genuine first rotation completes exactly once, on ledger-backed evidence", async () => {
    await activate(A.groupId, 1);
    await runCycles(A, membersA, 1, N);
    const g = await grp(A.groupId);
    expect(g.status).toBe("completed");
    const paid = (await payoutTxs(A.groupId)).filter(t => t.status === "success");
    expect(paid).toHaveLength(N);
    expect(new Set(paid.map(t => (t.metadata as any).recipient_user_id)).size).toBe(N);        // one payout per member
    const rot = (await supabase.from("group_rotations").select("*").eq("group_id", A.groupId)).data!;
    expect(rot).toHaveLength(1);
    expect(rot[0]).toMatchObject({ rotation_number: 1, status: "completed", kind: "initial" });
    expect((rot[0].evidence as any).verifiedTurns).toHaveLength(N);
    expect((await supabase.from("group_rotation_members").select("id").eq("rotation_id", rot[0].id)).data).toHaveLength(N);
    expect((await supabase.from("group_members").select("status").eq("group_id", A.groupId)).data!.every(m => m.status === "completed")).toBe(true);
    const verdict = await loadRotationVerdict(g, await getRotationInfo(A.groupId));
    expect("verdict" in verdict && verdict.verdict.complete).toBe(true);
  }, 900_000);

  it("retries and simultaneous completion checks do not pay anyone again or issue completion twice", async () => {
    const before = { payouts: (await payoutTxs(A.groupId)).length, ledger: await ledgerCount(), milestones: (await supabase.from("group_milestones").select("id").eq("group_id", A.groupId)).data!.length, rotations: (await supabase.from("group_rotations").select("id").eq("group_id", A.groupId)).data!.length };
    await Promise.all([runAutomaticGroupPayouts({ groupIds: [A.groupId] }), runAutomaticGroupPayouts({ groupIds: [A.groupId] }), finalizeRotationIfComplete(A.groupId, null), finalizeRotationIfComplete(A.groupId, null)]);
    expect((await payoutTxs(A.groupId)).length).toBe(before.payouts);
    expect(await ledgerCount()).toBe(before.ledger);
    expect((await supabase.from("group_milestones").select("id").eq("group_id", A.groupId)).data!.length).toBe(before.milestones);
    expect((await supabase.from("group_rotations").select("id").eq("group_id", A.groupId)).data!.length).toBe(before.rotations);
  }, 300_000);

  it("analytics for the finished first rotation read as complete", async () => {
    const k = await getGroupHealthKPIs(A.groupId);
    expect(k.cycleCompletionRate).toBe(1);
    expect(k.payoutSuccessRate).toBe(1);
  });

  // ── Renewal ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  it("renewal: two simultaneous requests create exactly one new rotation, and the previous rotation's records are preserved", async () => {
    const oldCycles = JSON.stringify((await supabase.from("group_cycles").select("id, cycle_number, status, payout_recipient_user_id").eq("group_id", A.groupId).order("cycle_number")).data);
    const oldPayouts = JSON.stringify((await payoutTxs(A.groupId)).map(t => [t.id, t.status]).sort());
    const oldRotation = JSON.stringify((await supabase.from("group_rotations").select("*").eq("group_id", A.groupId).eq("rotation_number", 1)).data);
    const ledgerBefore = await ledgerCount();

    const [r1, r2] = await Promise.all([renewGroup({ groupId: A.groupId, leaderUserId: membersA[0].userId }), renewGroup({ groupId: A.groupId, leaderUserId: membersA[0].userId })]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);                         // exactly one succeeded
    const rots = (await supabase.from("group_rotations").select("rotation_number, start_cycle, status, kind").eq("group_id", A.groupId).order("rotation_number")).data!;
    expect(rots).toHaveLength(2);
    expect(rots[1]).toMatchObject({ rotation_number: 2, start_cycle: N + 1, status: "forming", kind: "renewal" });

    const g = await grp(A.groupId);
    expect(g.status).toBe("forming");
    // history untouched
    expect(JSON.stringify((await supabase.from("group_cycles").select("id, cycle_number, status, payout_recipient_user_id").eq("group_id", A.groupId).order("cycle_number")).data)).toBe(oldCycles);
    expect(JSON.stringify((await payoutTxs(A.groupId)).map(t => [t.id, t.status]).sort())).toBe(oldPayouts);
    expect(JSON.stringify((await supabase.from("group_rotations").select("*").eq("group_id", A.groupId).eq("rotation_number", 1)).data)).toBe(oldRotation);
    expect(await ledgerCount()).toBe(ledgerBefore);                                 // renewal moves no money
    // membership state for the next rotation: leader confirmed, the others are pending invitations with a clean slate
    const ms = (await supabase.from("group_members").select("user_id, status, payout_collected, payout_position").eq("group_id", A.groupId)).data!;
    expect(ms.filter(m => m.status === "active")).toHaveLength(1);
    expect(ms.filter(m => m.status === "invited")).toHaveLength(N - 1);
    expect(ms.every(m => m.payout_collected === false && m.payout_position === null)).toBe(true);
    expect((await supabase.from("group_rotation_members").select("id").eq("group_id", A.groupId)).data).toHaveLength(N);       // the finished circle is kept
  }, 300_000);

  it("a renewed rotation: members re-confirm through the real admission function, it activates, and analytics read 0% not 100%", async () => {
    for (const m of membersA.slice(1)) {
      const row = (await supabase.from("group_members").select("id").eq("group_id", A.groupId).eq("user_id", m.userId).single()).data!;
      const admitted = await admitPendingMember({ memberId: row.id, userId: m.userId });
      expect(admitted.ok).toBe(true);
    }
    expect((await supabase.from("group_members").select("status").eq("group_id", A.groupId)).data!.every(m => m.status === "active")).toBe(true);
    await supabase.from("groups").update({ current_member_count: N }).eq("id", A.groupId);
    await activate(A.groupId, N + 1);
    const g = await grp(A.groupId);
    expect(g).toMatchObject({ status: "active", current_cycle: N + 1 });
    const cycles = (await supabase.from("group_cycles").select("cycle_number, payout_recipient_user_id").eq("group_id", A.groupId).gt("cycle_number", N).order("cycle_number")).data!;
    expect(cycles.map(c => c.cycle_number)).toEqual(Array.from({ length: N }, (_, i) => N + 1 + i));
    expect(new Set(cycles.map(c => c.payout_recipient_user_id)).size).toBe(N);
    const k = await getGroupHealthKPIs(A.groupId);
    expect(k.cycleCompletionRate).toBe(Math.round((1 / N) * 10000) / 10000);        // 1 of N in THIS rotation (was reported as 100%)
    expect(k.payoutSuccessRate).toBe(0);                                            // nothing paid yet in this rotation
  }, 300_000);

  it("the second rotation is judged only on its own evidence, completes once, and then analytics read 100%", async () => {
    // The first rotation's payouts must not satisfy (or block) the second: right now the rotation is NOT complete.
    const r0 = await finalizeRotationIfComplete(A.groupId, null);
    expect(r0.status).toBe("not_applicable");                                       // not on its last cycle
    await runCycles(A, membersA, N + 1, 2 * N);
    const g = await grp(A.groupId);
    expect(g.status).toBe("completed");
    const rot = (await supabase.from("group_rotations").select("rotation_number, status, kind, evidence").eq("group_id", A.groupId).order("rotation_number")).data!;
    expect(rot.map(r => [r.rotation_number, r.status, r.kind])).toEqual([[1, "completed", "initial"], [2, "completed", "renewal"]]);
    expect((rot[1].evidence as any).verifiedTurns).toHaveLength(N);
    expect((await payoutTxs(A.groupId)).filter(t => t.status === "success")).toHaveLength(2 * N);   // N per rotation, never more
    const k = await getGroupHealthKPIs(A.groupId);
    expect(k.cycleCompletionRate).toBe(1);
    expect(k.payoutSuccessRate).toBe(1);
  }, 900_000);
});
