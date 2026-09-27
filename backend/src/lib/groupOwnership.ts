import { supabase } from "./supabase";
import { getGroupPoolAccount, getGroupEmergencyFundAccount, EMERGENCY_FUND_CONTRIBUTION_RATE } from "./groupAccounts";

// ── Production Ledger Remediation (2026-08-20), Workstreams 3 & 4 ───────────
// First-class, read-only member-ownership attribution for a group's pool and
// Emergency Fund balances. Both are computed entirely from existing tables
// (group_cycle_contributions, group_cycles, transactions,
// group_emergency_fund_debts) — no ledger, schema, or RPC change was needed;
// the underlying immutable records already contain everything required.
//
// These functions answer a question, they do not move money — nothing here
// writes to accounts or ledger_entries.

const PAID_STATUSES = ["paid_early", "paid_on_time", "paid_late", "recovered"];

// ── Group Pool ────────────────────────────────────────────────────────────
//
// CHiUBA runs a classic ROSCA (rotating collective savings), not a
// refundable-pro-rata pool — confirmed directly from payoutEngine.ts:
// payoutAmount = netPerMemberContribution * current_member_count, a FIXED
// one-cycle-collection amount paid entirely to ONE member by rotation, never
// split back pro-rata to contributors. A member who already received their
// payout earlier in the rotation keeps contributing to later cycles, and
// those contributions are NOT "their money coming back" — they are
// currently-owned shares of a not-yet-disbursed future cycle. So "ownership
// %" is not a constant per member and is not lifetime-contributed-minus-
// lifetime-received; it is scoped to whichever cycle's contributions have
// not yet been paid out.
//
// Confirmed via payoutEngine.ts:477 (`current_cycle` only advances AFTER a
// payout's money movement has already succeeded, in the same function call)
// that at most ONE cycle's contributions can be sitting undisbursed in the
// pool at any given time — /groups/contribute always collects against
// `group.current_cycle` specifically, never ahead of it. So ownership of
// the pool's current balance = sum of that single open cycle's paid
// contributions, per member, net of the Emergency Fund skim.
//
// Known edge case, disclosed rather than hidden: if the process crashes
// between the payout's money movement succeeding and current_cycle
// advancing (two separate statements, not one atomic RPC — see
// payoutEngine.ts:440-479), there is a narrow window where this function
// could be called against a cycle number that has technically already been
// paid out. This mirrors a class of partial-failure window already known
// elsewhere in this codebase (stranded-transaction recovery) — not solved
// here, since solving it is a payoutEngine.ts concern, not an ownership-
// query concern. unattributedAmount below is exactly how this function
// surfaces that possibility rather than silently assuming it away.

export type MemberPoolOwnership = {
  userId: string;
  memberId: string;
  amount: number;
};

export type GroupPoolOwnershipResult = {
  groupId: string;
  cycleNumber: number;
  poolBalance: number;
  members: MemberPoolOwnership[];
  attributedTotal: number;
  unattributedAmount: number; // poolBalance − attributedTotal; nonzero means investigate (EF top-up mid-flight, the crash window above, or a real bug) — never silently dropped
  invariantHolds: boolean;    // unattributedAmount === 0 (within a 1 kobo tolerance)
};

export async function getGroupPoolOwnership(groupId: string): Promise<GroupPoolOwnershipResult> {
  const { data: group, error: groupError } = await supabase
    .from("groups")
    .select("id, current_cycle, contribution_amount")
    .eq("id", groupId)
    .single();
  if (groupError || !group) {
    throw new Error(`getGroupPoolOwnership: group not found (${groupId}): ${groupError?.message}`);
  }

  const poolAccount = await getGroupPoolAccount(groupId);
  if (!poolAccount) {
    throw new Error(`getGroupPoolOwnership: no group_pool account for group ${groupId}`);
  }

  const cycleNumber = group.current_cycle ?? 1;
  const efAmount = Math.round(group.contribution_amount * EMERGENCY_FUND_CONTRIBUTION_RATE);
  const poolAmountPerContribution = group.contribution_amount - efAmount;

  const { data: contributions, error: contribError } = await supabase
    .from("group_cycle_contributions")
    .select("member_id, user_id, status")
    .eq("group_id", groupId)
    .eq("cycle_number", cycleNumber)
    .in("status", PAID_STATUSES);
  if (contribError) {
    throw new Error(`getGroupPoolOwnership: failed to read group_cycle_contributions: ${contribError.message}`);
  }

  // Duplicate-contribution protection (groups.ts's atomic transaction_id
  // claim) guarantees at most one paid row per (group, cycle, member) — each
  // row here represents exactly one contribution of poolAmountPerContribution.
  const members: MemberPoolOwnership[] = (contributions ?? []).map(c => ({
    userId: c.user_id,
    memberId: c.member_id,
    amount: poolAmountPerContribution,
  }));

  const attributedTotal = members.reduce((s, m) => s + m.amount, 0);
  const unattributedAmount = Math.round((poolAccount.balance - attributedTotal) * 100) / 100;

  return {
    groupId,
    cycleNumber,
    poolBalance: poolAccount.balance,
    members,
    attributedTotal,
    unattributedAmount,
    invariantHolds: Math.abs(unattributedAmount) < 0.01,
  };
}

// ── Group Emergency Fund ──────────────────────────────────────────────────
//
// Unlike the pool, the Emergency Fund is a genuine shared mutual reserve,
// not a rotation — confirmed directly: every contribution skims the same
// 3% (groups.ts's efAmount = round(amount * EMERGENCY_FUND_CONTRIBUTION_RATE))
// regardless of whose shortfall it may later cover, and a disbursement
// covers whichever member's payout is short THIS cycle, not "that
// contributor's own" reserve. There is no discrete per-cycle claim the way
// the pool has. The economically correct attribution for a shared reserve
// is pro-rata by relative historical contribution — not equal split by
// current membership count (a member who joined cycle 8 of 10 has
// contributed far less than one who has been in since cycle 1, and a flat
// per-head split would misattribute the difference).
//
// "Historical contribution" (2026-09-26 audit) means every real cash inflow
// a member has personally put into this fund — both their 3% skim on each
// regular contribution AND any emergency_fund_repayment they've made paying
// back a past debt. A repayment is not a "contribution" record (it's its
// own transaction_type, created by voluntarilyRepayDebt()/payout-deduction),
// but it moves the exact same real money into the exact same EF account —
// excluding it would mean a member who fully repays a debt gets zero
// ownership credit for money that came specifically out of their own
// pocket, silently diluting their true share into every other member's.
//
// Outstanding Emergency Fund DEBT (group_emergency_fund_debts — a member
// who defaulted and had their shortfall covered) is reported separately,
// never netted against ownership: contributing-to-the-reserve and owing-the-
// reserve-money-back are two different economic facts, and silently netting
// them would hide the debt. Debt is also reported regardless of membership
// status (below) — an exit forfeits a claim on the fund, never a debt owed
// to it.
//
// Membership boundary (2026-09-26 audit): ownership is tied to CURRENT
// active membership, not lifetime history. A member who voluntarily leaves
// or is removed forfeits their accumulated share to the remaining group —
// the correct default for a mutual reserve that exists to protect whoever
// is still actually exposed to the rotation, not a redeemable individual
// deposit. Their historical contribution is therefore excluded from BOTH
// the numerator and denominator of the pro-rata split, which is exactly
// what "forfeited to the remaining group" means in practice: the same fund
// balance, now divided only among active members' relative shares, so it's
// implicitly redistributed rather than sitting unclaimed. A departed member
// with contribution history but no debt is omitted from `members` entirely
// (nothing left to report); one with outstanding debt still appears, with
// shareAmount 0 and isActiveMember false, so the debt is never hidden.
//
// Rounding: raw pro-rata shares (among active members only) are rounded to
// the nearest naira per member, then the last member (by userId, for
// determinism) absorbs whatever whole-naira remainder rounding left over,
// so SUM(active members' shareAmount) always equals the fund's balance
// exactly rather than drifting by a few kobo across many members. If there
// is no active-member contribution history to attribute against (every
// contributor has since left/been removed, or a nonzero balance with zero
// recorded contributions — should not happen, but not assumed away), the
// entire balance is reported as unattributedAmount instead of being
// silently divided by zero or misattributed to the wrong members.

export type MemberEmergencyFundOwnership = {
  userId: string;
  lifetimeContribution: number; // this member's total historical EF inflow (contributions + repayments), this group
  shareAmount: number;          // pro-rata share of the CURRENT balance — 0 if not an active member (forfeited)
  outstandingDebt: number;      // group_emergency_fund_debts.remaining_amount, summed — reported regardless of membership status, never netted into shareAmount
  isActiveMember: boolean;      // false = has left/been removed; their historical contribution was excluded from the pro-rata split entirely
};

export type GroupEmergencyFundOwnershipResult = {
  groupId: string;
  efBalance: number;
  members: MemberEmergencyFundOwnership[];
  attributedTotal: number;
  unattributedAmount: number;
  invariantHolds: boolean;
};

export async function getGroupEmergencyFundOwnership(groupId: string): Promise<GroupEmergencyFundOwnershipResult> {
  const efAccount = await getGroupEmergencyFundAccount(groupId);
  if (!efAccount) {
    throw new Error(`getGroupEmergencyFundOwnership: no group_emergency_fund account for group ${groupId}`);
  }

  // Every successful contribution transaction this group has ever had,
  // regardless of cycle — the EF is never drained per-cycle the way the
  // pool is, so its ownership basis is the group's full contribution
  // history, not just the currently-open cycle.
  const { data: contribTxs, error: contribError } = await supabase
    .from("transactions")
    .select("initiated_by, metadata")
    .eq("transaction_type", "contribution")
    .eq("status", "success")
    .contains("metadata", { group_id: groupId });
  if (contribError) {
    throw new Error(`getGroupEmergencyFundOwnership: failed to read contribution transactions: ${contribError.message}`);
  }

  // Every successful debt repayment this group has ever had — a genuine
  // second inflow source into the same EF account, distinct from
  // "contribution" (see the comment block above this function). Unlike a
  // contribution, where only the 3% skim (metadata.emergency_fund_amount)
  // goes to the EF, a repayment's ENTIRE total_amount goes to the EF — it
  // exists to pay the EF back, not to fund a pool + EF split.
  const { data: repaymentTxs, error: repaymentError } = await supabase
    .from("transactions")
    .select("initiated_by, total_amount")
    .eq("transaction_type", "emergency_fund_repayment")
    .eq("status", "success")
    .contains("metadata", { group_id: groupId });
  if (repaymentError) {
    throw new Error(`getGroupEmergencyFundOwnership: failed to read repayment transactions: ${repaymentError.message}`);
  }

  const lifetimeByUser = new Map<string, number>();
  for (const tx of contribTxs ?? []) {
    if (!tx.initiated_by) continue;
    const meta = (tx.metadata ?? {}) as Record<string, unknown>;
    const efAmount = typeof meta.emergency_fund_amount === "number" ? meta.emergency_fund_amount : 0;
    lifetimeByUser.set(tx.initiated_by, (lifetimeByUser.get(tx.initiated_by) ?? 0) + efAmount);
  }
  for (const tx of repaymentTxs ?? []) {
    if (!tx.initiated_by) continue;
    const amount = typeof tx.total_amount === "number" ? tx.total_amount : 0;
    lifetimeByUser.set(tx.initiated_by, (lifetimeByUser.get(tx.initiated_by) ?? 0) + amount);
  }

  const { data: debts, error: debtError } = await supabase
    .from("group_emergency_fund_debts")
    .select("user_id, remaining_amount")
    .eq("group_id", groupId)
    .neq("status", "repaid");
  if (debtError) {
    throw new Error(`getGroupEmergencyFundOwnership: failed to read group_emergency_fund_debts: ${debtError.message}`);
  }
  const debtByUser = new Map<string, number>();
  for (const d of debts ?? []) {
    debtByUser.set(d.user_id, (debtByUser.get(d.user_id) ?? 0) + (d.remaining_amount ?? 0));
  }

  // Active-membership boundary — a member who has left/been removed
  // forfeits their ownership claim (see the comment block above). Anyone
  // with lifetime contribution history but no current group_members row at
  // all (should not happen — a user can't have contributed without ever
  // being a member — but not assumed away) is treated as inactive rather
  // than throwing, same "surface it, don't hide it" posture as the rest of
  // this function.
  const { data: memberRows, error: memberError } = await supabase
    .from("group_members")
    .select("user_id, status")
    .eq("group_id", groupId);
  if (memberError) {
    throw new Error(`getGroupEmergencyFundOwnership: failed to read group_members: ${memberError.message}`);
  }
  const activeStatusByUser = new Map<string, boolean>();
  for (const m of memberRows ?? []) {
    activeStatusByUser.set(m.user_id, m.status === "active");
  }
  const isActive = (userId: string): boolean => activeStatusByUser.get(userId) ?? false;

  // The pro-rata split only ever runs over ACTIVE members' lifetime
  // contribution — an inactive member's history is excluded from both the
  // numerator and denominator, which is what "forfeited to the remaining
  // group" means in practice: the same balance, now divided only among
  // whoever is still actually exposed to the rotation.
  const activeLifetimeByUser = new Map(
    [...lifetimeByUser.entries()].filter(([userId]) => isActive(userId))
  );
  const totalActiveLifetimeContribution = [...activeLifetimeByUser.values()].reduce((s, v) => s + v, 0);

  // Anyone who needs to appear in the result even though they're excluded
  // from the pro-rata split: inactive members who still carry outstanding
  // debt. An inactive member with history but no debt is simply omitted —
  // there's nothing left to report once their claim is forfeited.
  const inactiveDebtorIds = [...debtByUser.keys()].filter(userId => !isActive(userId));

  if (totalActiveLifetimeContribution <= 0) {
    // No active member has any attributable contribution history — do not
    // divide by zero, do not guess an attribution. Report the whole balance
    // as unattributed so it's investigated, not hidden. Former debtors
    // still surface here (shareAmount 0, debt intact) rather than vanishing.
    const members: MemberEmergencyFundOwnership[] = inactiveDebtorIds.map(userId => ({
      userId,
      lifetimeContribution: lifetimeByUser.get(userId) ?? 0,
      shareAmount: 0,
      outstandingDebt: debtByUser.get(userId) ?? 0,
      isActiveMember: false,
    }));
    return {
      groupId,
      efBalance: efAccount.balance,
      members,
      attributedTotal: 0,
      unattributedAmount: Math.round(efAccount.balance * 100) / 100,
      invariantHolds: Math.abs(efAccount.balance) < 0.01,
    };
  }

  const activeUserIds = [...activeLifetimeByUser.keys()].sort(); // deterministic order for the remainder absorption below
  const rawShares = activeUserIds.map(userId => {
    const lifetimeContribution = activeLifetimeByUser.get(userId)!;
    const raw = (lifetimeContribution / totalActiveLifetimeContribution) * efAccount.balance;
    return { userId, lifetimeContribution, raw };
  });

  const activeMembers: MemberEmergencyFundOwnership[] = rawShares.map((s, i) => {
    const isLast = i === rawShares.length - 1;
    const roundedSoFar = rawShares.slice(0, i).reduce((sum, r) => sum + Math.round(r.raw), 0);
    const shareAmount = isLast
      ? Math.round((efAccount.balance - roundedSoFar) * 100) / 100 // absorbs the whole-naira remainder so the sum is exact
      : Math.round(s.raw);
    return {
      userId: s.userId,
      lifetimeContribution: s.lifetimeContribution,
      shareAmount,
      outstandingDebt: debtByUser.get(s.userId) ?? 0,
      isActiveMember: true,
    };
  });

  const forfeitedDebtorMembers: MemberEmergencyFundOwnership[] = inactiveDebtorIds.map(userId => ({
    userId,
    lifetimeContribution: lifetimeByUser.get(userId) ?? 0,
    shareAmount: 0,
    outstandingDebt: debtByUser.get(userId) ?? 0,
    isActiveMember: false,
  }));

  const members = [...activeMembers, ...forfeitedDebtorMembers];
  const attributedTotal = activeMembers.reduce((s, m) => s + m.shareAmount, 0);
  const unattributedAmount = Math.round((efAccount.balance - attributedTotal) * 100) / 100;

  return {
    groupId,
    efBalance: efAccount.balance,
    members,
    attributedTotal,
    unattributedAmount,
    invariantHolds: Math.abs(unattributedAmount) < 0.01,
  };
}
