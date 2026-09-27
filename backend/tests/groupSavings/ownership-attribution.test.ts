import { describe, it, expect, afterEach } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { creditAccount } from "../../src/lib/ledger";
import { getGroupPoolOwnership, getGroupEmergencyFundOwnership } from "../../src/lib/groupOwnership";

// Production Ledger Remediation (2026-08-20), Workstreams 3 & 4 — regression
// coverage for the first-class member-ownership attribution functions.
// Fixtures are constructed directly against the same tables the real
// /groups/contribute route writes (group_cycle_contributions, transactions
// with metadata.group_id/emergency_fund_amount, real pool/EF account
// credits via the real process_ledger_credit RPC) rather than driving the
// full HTTP route — same approach as the existing
// reconciliation/emergency-fund-debt-check.test.ts fixture style. This
// suite's job is the ownership functions' own correctness, not the
// contribution route's (already covered elsewhere).

let createdGroupIds: string[] = [];
let createdAccountIds: string[] = [];
let createdContributionIds: string[] = [];
let createdTransactionIds: string[] = [];
let createdDebtIds: string[] = [];

afterEach(async () => {
  if (createdDebtIds.length > 0) await supabase.from("group_emergency_fund_debts").delete().in("id", createdDebtIds);
  if (createdContributionIds.length > 0) await supabase.from("group_cycle_contributions").delete().in("id", createdContributionIds);
  // transactions/ledger_entries are never deleted (immutable) — only the
  // disposable group/member/account/contribution rows are cleaned up.
  if (createdGroupIds.length > 0) {
    await supabase.from("group_members").delete().in("group_id", createdGroupIds);
    await supabase.from("groups").delete().in("id", createdGroupIds);
  }
  createdGroupIds = [];
  createdAccountIds = [];
  createdContributionIds = [];
  createdTransactionIds = [];
  createdDebtIds = [];
});

const CONTRIBUTION_AMOUNT = 20000;
const EF_PER_CONTRIBUTION = 600; // round(20000 * 0.03)
const POOL_PER_CONTRIBUTION = 19400;

async function setupGroup(currentCycle: number): Promise<{ groupId: string; poolAccountId: string; efAccountId: string }> {
  const leader = await createTestUser(`ownership-leader-${Date.now()}`);
  const groupId = uuidv4();
  const { error: groupError } = await supabase.from("groups").insert({
    id: groupId,
    name: `ZZ_TEST_OWNERSHIP_${Date.now()}`,
    created_by: leader.userId,
    contribution_amount: CONTRIBUTION_AMOUNT,
    contribution_frequency: "weekly",
    start_date: new Date().toISOString().slice(0, 10),
    status: "active",
    current_cycle: currentCycle,
    current_member_count: 3,
  });
  if (groupError) throw new Error(`Failed to create test group: ${groupError.message}`);
  createdGroupIds.push(groupId);

  const poolAccountId = uuidv4();
  const efAccountId = uuidv4();
  const { error: acctError } = await supabase.from("accounts").insert([
    { id: poolAccountId, account_number: `ZZT${Date.now()}1`, account_type: "group_pool", owner_type: "group", owner_id: groupId, balance: 0, account_status: "active" },
    { id: efAccountId, account_number: `ZZT${Date.now()}2`, account_type: "group_emergency_fund", owner_type: "group", owner_id: groupId, balance: 0, account_status: "active" },
  ]);
  if (acctError) throw new Error(`Failed to create pool/EF accounts: ${acctError.message}`);
  createdAccountIds.push(poolAccountId, efAccountId);

  return { groupId, poolAccountId, efAccountId };
}

// Records one paid contribution exactly the way /groups/contribute does:
// a transaction with initiated_by + metadata.group_id/emergency_fund_amount,
// a group_cycle_contributions row referencing it, and real credits to the
// pool and EF accounts.
// ledger_entries.transaction_id is a real foreign key into transactions —
// every credit needs a real backing row first.
async function creditWithBackingTransaction(accountId: string, amount: number, description: string): Promise<void> {
  const transactionId = uuidv4();
  const { error: txError } = await supabase.from("transactions").insert({
    id: transactionId, transaction_type: "deposit", status: "success", total_amount: amount,
    metadata: { test: "ownership-attribution-regression" },
  });
  if (txError) throw new Error(`Failed to insert backing transaction: ${txError.message}`);
  await creditAccount({ accountId, transactionId, amount, description });
}

async function recordContribution(params: {
  groupId: string; poolAccountId: string; efAccountId: string;
  userId: string; memberId: string; cycleNumber: number;
}): Promise<void> {
  const { groupId, poolAccountId, efAccountId, userId, memberId, cycleNumber } = params;
  const transactionId = uuidv4();

  const { error: txError } = await supabase.from("transactions").insert({
    id: transactionId,
    transaction_type: "contribution",
    status: "success",
    total_amount: CONTRIBUTION_AMOUNT,
    initiated_by: userId,
    metadata: { group_id: groupId, cycle: cycleNumber, emergency_fund_amount: EF_PER_CONTRIBUTION },
  });
  if (txError) throw new Error(`Failed to insert contribution transaction: ${txError.message}`);
  createdTransactionIds.push(transactionId);

  const { data: contribRow, error: contribError } = await supabase
    .from("group_cycle_contributions")
    .insert({
      group_id: groupId, cycle_number: cycleNumber, member_id: memberId, user_id: userId,
      status: "paid_on_time", paid_at: new Date().toISOString(), transaction_id: transactionId,
    })
    .select("id")
    .single();
  if (contribError || !contribRow) throw new Error(`Failed to insert group_cycle_contributions: ${contribError?.message}`);
  createdContributionIds.push(contribRow.id);

  // Reuses the same transactionId as the contribution record itself —
  // matches how the real process_group_contribution_split RPC works (one
  // transaction, multiple ledger entries), and avoids a second FK insert.
  await creditAccount({ accountId: poolAccountId, transactionId, amount: POOL_PER_CONTRIBUTION, description: "TEST contribution pool credit" });
  await creditAccount({ accountId: efAccountId, transactionId, amount: EF_PER_CONTRIBUTION, description: "TEST contribution EF credit" });
}

async function addMember(groupId: string, userId: string, role: "leader" | "member" = "member"): Promise<string> {
  const { data, error } = await supabase.from("group_members").insert({ group_id: groupId, user_id: userId, role, status: "active" }).select("id").single();
  if (error || !data) throw new Error(`Failed to add group member: ${error?.message}`);
  return data.id;
}

describe("getGroupPoolOwnership", () => {
  it("attributes the current cycle's pool balance exactly to the members who paid it, and excludes an unpaid member", async () => {
    const { groupId, poolAccountId, efAccountId } = await setupGroup(1);
    const [a, b, c, unpaid] = await Promise.all([
      createTestUser(`pool-a-${Date.now()}`), createTestUser(`pool-b-${Date.now()}`),
      createTestUser(`pool-c-${Date.now()}`), createTestUser(`pool-unpaid-${Date.now()}`),
    ]);
    const [memberA, memberB, memberC] = await Promise.all([
      addMember(groupId, a.userId, "leader"), addMember(groupId, b.userId), addMember(groupId, c.userId),
    ]);
    await addMember(groupId, unpaid.userId); // never contributes — must not appear

    await recordContribution({ groupId, poolAccountId, efAccountId, userId: a.userId, memberId: memberA, cycleNumber: 1 });
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: b.userId, memberId: memberB, cycleNumber: 1 });
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: c.userId, memberId: memberC, cycleNumber: 1 });

    const result = await getGroupPoolOwnership(groupId);

    expect(result.poolBalance).toBe(POOL_PER_CONTRIBUTION * 3);
    expect(result.members).toHaveLength(3);
    expect(result.members.every(m => m.amount === POOL_PER_CONTRIBUTION)).toBe(true);
    expect(result.members.some(m => m.userId === unpaid.userId)).toBe(false);
    expect(result.attributedTotal).toBe(result.poolBalance);
    expect(result.unattributedAmount).toBe(0);
    expect(result.invariantHolds).toBe(true);
  }, 30000);

  it("detects and surfaces an unattributed pool balance rather than assuming the invariant holds", async () => {
    const { groupId, poolAccountId, efAccountId } = await setupGroup(1);
    const a = await createTestUser(`pool-stray-${Date.now()}`);
    const memberA = await addMember(groupId, a.userId, "leader");
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: a.userId, memberId: memberA, cycleNumber: 1 });

    // Simulate a stray/unexplained credit landing in the pool that no
    // contribution record backs — exactly the class of real discrepancy
    // this function must never silently absorb.
    await creditWithBackingTransaction(poolAccountId, 5000, "TEST stray unattributed credit");

    const result = await getGroupPoolOwnership(groupId);
    expect(result.attributedTotal).toBe(POOL_PER_CONTRIBUTION);
    expect(result.poolBalance).toBe(POOL_PER_CONTRIBUTION + 5000);
    expect(result.unattributedAmount).toBe(5000);
    expect(result.invariantHolds).toBe(false);
  }, 30000);
});

describe("getGroupEmergencyFundOwnership", () => {
  it("attributes the EF balance pro-rata to lifetime contribution, not equal membership split, and reports debt separately without netting it", async () => {
    const { groupId, poolAccountId, efAccountId } = await setupGroup(2);
    const [a, b, c] = await Promise.all([
      createTestUser(`ef-a-${Date.now()}`), createTestUser(`ef-b-${Date.now()}`), createTestUser(`ef-c-${Date.now()}`),
    ]);
    const [memberA, memberB, memberC] = await Promise.all([
      addMember(groupId, a.userId, "leader"), addMember(groupId, b.userId), addMember(groupId, c.userId),
    ]);

    // A and C contributed once (cycle 1); B contributed twice (cycles 1 and
    // 2) — deliberately unequal, so a flat 1/3-each split would be provably
    // wrong and the pro-rata formula is the only one that can pass this.
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: a.userId, memberId: memberA, cycleNumber: 1 });
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: b.userId, memberId: memberB, cycleNumber: 1 });
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: c.userId, memberId: memberC, cycleNumber: 1 });
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: b.userId, memberId: memberB, cycleNumber: 2 });

    // A has an outstanding EF debt from a past default — must be reported,
    // must NOT reduce A's shareAmount below their real historical share.
    // Both FK targets must be real rows (group_emergency_fund_debts has
    // hard FKs into group_cycle_contributions and transactions) — reuses
    // A's own real cycle-1 contribution row rather than a fabricated UUID.
    const { data: aContribRow, error: aContribLookupError } = await supabase
      .from("group_cycle_contributions")
      .select("id")
      .eq("group_id", groupId).eq("member_id", memberA).eq("cycle_number", 1)
      .single();
    if (aContribLookupError || !aContribRow) throw new Error(`Failed to find A's contribution row: ${aContribLookupError?.message}`);

    const disbursementTxId = uuidv4();
    const { error: disbursementTxError } = await supabase.from("transactions").insert({
      id: disbursementTxId, transaction_type: "emergency_fund_disbursement", status: "success", total_amount: 500,
      metadata: { group_id: groupId, test: "ownership-attribution-regression" },
    });
    if (disbursementTxError) throw new Error(`Failed to insert test disbursement transaction: ${disbursementTxError.message}`);
    createdTransactionIds.push(disbursementTxId);

    const { data: debtRow, error: debtError } = await supabase
      .from("group_emergency_fund_debts")
      .insert({
        group_id: groupId, cycle_number: 1, member_id: memberA, user_id: a.userId,
        group_cycle_contribution_id: aContribRow.id, disbursement_transaction_id: disbursementTxId,
        original_amount: 500, repaid_amount: 0, status: "outstanding", reconciliation_note: {},
      })
      .select("id")
      .single();
    if (debtError || !debtRow) throw new Error(`Failed to insert test debt: ${debtError?.message}`);
    createdDebtIds.push(debtRow.id);

    const result = await getGroupEmergencyFundOwnership(groupId);

    expect(result.efBalance).toBe(EF_PER_CONTRIBUTION * 4); // 3 members x1 + B x1 extra = 4 contributions total
    const byUser = new Map(result.members.map(m => [m.userId, m]));

    // A and C each contributed 1/4 of total lifetime EF -> 1/4 share; B contributed 2/4 -> half.
    expect(byUser.get(a.userId)!.shareAmount).toBe(EF_PER_CONTRIBUTION);
    expect(byUser.get(c.userId)!.shareAmount).toBe(EF_PER_CONTRIBUTION);
    expect(byUser.get(b.userId)!.shareAmount).toBe(EF_PER_CONTRIBUTION * 2);

    // Debt reported, not netted — A's share is still their real historical share.
    expect(byUser.get(a.userId)!.outstandingDebt).toBe(500);
    expect(byUser.get(b.userId)!.outstandingDebt).toBe(0);

    expect(result.attributedTotal).toBe(result.efBalance);
    expect(result.unattributedAmount).toBe(0);
    expect(result.invariantHolds).toBe(true);
  }, 30000);

  it("reports the full balance as unattributed rather than dividing by zero when there is no contribution history", async () => {
    const { groupId, efAccountId } = await setupGroup(1);
    // Balance exists (e.g. a manual/admin top-up) but no contribution ever recorded it.
    await creditWithBackingTransaction(efAccountId, 1000, "TEST EF balance with no contribution history");

    const result = await getGroupEmergencyFundOwnership(groupId);
    expect(result.members).toEqual([]);
    expect(result.efBalance).toBe(1000);
    expect(result.unattributedAmount).toBe(1000);
    expect(result.invariantHolds).toBe(false);
  }, 30000);

  it("2026-09-26 audit: includes a real emergency_fund_repayment transaction in the repayer's lifetime ownership basis, not just contributions", async () => {
    const { groupId, poolAccountId, efAccountId } = await setupGroup(1);
    const [a, b] = await Promise.all([createTestUser(`ef-repay-a-${Date.now()}`), createTestUser(`ef-repay-b-${Date.now()}`)]);
    const [memberA, memberB] = await Promise.all([addMember(groupId, a.userId, "leader"), addMember(groupId, b.userId)]);

    // A and B each contribute once — equal lifetime basis before any repayment.
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: a.userId, memberId: memberA, cycleNumber: 1 });
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: b.userId, memberId: memberB, cycleNumber: 1 });

    // A repays a past debt in full — a real emergency_fund_repayment
    // transaction moving A's own money into the EF account, distinct from a
    // "contribution" record. This must count toward A's ownership basis.
    const repaymentAmount = 2000;
    const repaymentTxId = uuidv4();
    const { error: repayTxError } = await supabase.from("transactions").insert({
      id: repaymentTxId, transaction_type: "emergency_fund_repayment", status: "success",
      total_amount: repaymentAmount, initiated_by: a.userId,
      metadata: { group_id: groupId, test: "ownership-attribution-repayment-inclusion" },
    });
    if (repayTxError) throw new Error(`Failed to insert test repayment transaction: ${repayTxError.message}`);
    createdTransactionIds.push(repaymentTxId);
    await creditAccount({ accountId: efAccountId, transactionId: repaymentTxId, amount: repaymentAmount, description: "TEST EF repayment credit" });

    const result = await getGroupEmergencyFundOwnership(groupId);
    const byUser = new Map(result.members.map(m => [m.userId, m]));

    // A's basis = original EF skim + the full repayment; B's is unchanged.
    expect(byUser.get(a.userId)!.lifetimeContribution).toBe(EF_PER_CONTRIBUTION + repaymentAmount);
    expect(byUser.get(b.userId)!.lifetimeContribution).toBe(EF_PER_CONTRIBUTION);

    // Balance = 2 contributions' EF skim + the repayment; A now owns the
    // majority share because their repayment is real money they put back in.
    expect(result.efBalance).toBe(EF_PER_CONTRIBUTION * 2 + repaymentAmount);
    expect(byUser.get(a.userId)!.shareAmount).toBeGreaterThan(byUser.get(b.userId)!.shareAmount);
    expect(result.attributedTotal).toBe(result.efBalance);
    expect(result.invariantHolds).toBe(true);
  }, 30000);

  it("2026-09-26 audit: a removed member forfeits their EF ownership share to remaining active members, but keeps their outstanding debt visible", async () => {
    const { groupId, poolAccountId, efAccountId } = await setupGroup(1);
    const [a, b] = await Promise.all([createTestUser(`ef-forfeit-a-${Date.now()}`), createTestUser(`ef-forfeit-b-${Date.now()}`)]);
    const [memberA, memberB] = await Promise.all([addMember(groupId, a.userId, "leader"), addMember(groupId, b.userId)]);

    // Equal contributions — a flat 50/50 split before removal.
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: a.userId, memberId: memberA, cycleNumber: 1 });
    await recordContribution({ groupId, poolAccountId, efAccountId, userId: b.userId, memberId: memberB, cycleNumber: 1 });

    // B has an outstanding debt, backed by a real contribution row (FK requirement).
    const { data: bContribRow, error: bContribLookupError } = await supabase
      .from("group_cycle_contributions").select("id").eq("group_id", groupId).eq("member_id", memberB).eq("cycle_number", 1).single();
    if (bContribLookupError || !bContribRow) throw new Error(`Failed to find B's contribution row: ${bContribLookupError?.message}`);
    const disbursementTxId = uuidv4();
    await supabase.from("transactions").insert({
      id: disbursementTxId, transaction_type: "emergency_fund_disbursement", status: "success", total_amount: 300,
      metadata: { group_id: groupId, test: "ownership-attribution-forfeiture" },
    });
    createdTransactionIds.push(disbursementTxId);
    const { data: debtRow } = await supabase.from("group_emergency_fund_debts").insert({
      group_id: groupId, cycle_number: 1, member_id: memberB, user_id: b.userId,
      group_cycle_contribution_id: bContribRow.id, disbursement_transaction_id: disbursementTxId,
      original_amount: 300, repaid_amount: 0, status: "outstanding", reconciliation_note: {},
    }).select("id").single();
    createdDebtIds.push(debtRow!.id);

    // B is removed from the group — their EF ownership must forfeit, their debt must not.
    await supabase.from("group_members").update({ status: "removed" }).eq("id", memberB);

    const result = await getGroupEmergencyFundOwnership(groupId);
    const byUser = new Map(result.members.map(m => [m.userId, m]));

    // A is the only active member left — the entire balance is now theirs,
    // not just their original 50%. This IS the forfeiture: B's historical
    // share was redistributed, not left unclaimed.
    expect(byUser.get(a.userId)!.isActiveMember).toBe(true);
    expect(byUser.get(a.userId)!.shareAmount).toBe(result.efBalance);

    // B still appears (debt must never be hidden), with zero share and the
    // debt fully intact — exit forfeits ownership, never debt.
    expect(byUser.get(b.userId)!.isActiveMember).toBe(false);
    expect(byUser.get(b.userId)!.shareAmount).toBe(0);
    expect(byUser.get(b.userId)!.outstandingDebt).toBe(300);

    expect(result.attributedTotal).toBe(result.efBalance);
    expect(result.invariantHolds).toBe(true);
  }, 30000);
});
