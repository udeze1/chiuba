import { describe, it, expect, afterAll } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { insertAccountsFixture, deleteAccountsFixture, ownerAttempt } from "../helpers/financialFixtures";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { computePosition } from "../../src/lib/treasury";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { getSuspenseAccount } from "../../src/lib/platformAccounts";
import { getGroupPoolOwnership, getGroupEmergencyFundOwnership } from "../../src/lib/groupOwnership";

// Production Ledger Remediation (2026-08-20) — mandatory final end-to-end
// verification. Exercises the ₦10,000,000 scenario across every fix in this
// pass together (treasury float correctness, ownership attribution,
// immutability, negative-balance rejection), against the real live
// Supabase project. Workstream-specific correctness (account-type
// inclusion/exclusion at the unit level, the pro-rata EF formula, the
// external-partner-balance comparison logic) is already covered by
// tests/treasury/float-account-types.test.ts,
// tests/groupSavings/ownership-attribution.test.ts, and
// tests/reconciliation/external-partner-balance.test.ts respectively — not
// duplicated here. This file's job is proving the pieces work TOGETHER
// against one coherent, deterministic scenario, plus the two invariants
// (immutability, non-negative balances) that apply to the whole system
// rather than to any one workstream.

let createdUserAccountIds: string[] = [];
let createdGroupId: string | null = null;
let createdGroupAccountIds: string[] = [];

afterAll(async () => {
  if (createdGroupId) {
    await supabase.from("group_members").delete().eq("group_id", createdGroupId);
    await supabase.from("group_cycle_contributions").delete().eq("group_id", createdGroupId);
    await supabase.from("groups").delete().eq("id", createdGroupId);
  }
  if (createdGroupAccountIds.length > 0) {
    await deleteAccountsFixture(createdGroupAccountIds);
  }
  // User accounts and every ledger entry created by this scenario are left
  // in place — consistent with this codebase's established convention
  // (immutable ledger, real integration tests never reverse real money
  // movement; see tests/helpers/testUser.ts's own comment on this).
});

async function creditWithBackingTransaction(accountId: string, amount: number, description: string, initiatedBy?: string): Promise<void> {
  const transactionId = uuidv4();
  const { error: txError } = await supabase.from("transactions").insert({
    id: transactionId, transaction_type: "deposit", status: "success", total_amount: amount,
    initiated_by: initiatedBy ?? null,
    metadata: { test: "ledger-remediation-e2e", scenario: "10M" },
  });
  if (txError) throw new Error(`Failed to insert backing transaction: ${txError.message}`);
  await creditAccount({ accountId, transactionId, amount, description });
}

describe("₦10,000,000 end-to-end scenario", () => {
  it("computePosition()'s totalFloat increases by exactly ₦10,000,000 when this exact scenario is created", async () => {
    // Five personal balances (₦9,350,000) + one group's pool/EF (₦618,000) +
    // a suspense credit (₦32,000) = ₦10,000,000 customer float, exactly —
    // the same shape as the illustrative table from the original audit,
    // now actually constructed and measured against real code.
    const [alice, bob, carol, david, emma] = await Promise.all([
      createTestUser(`e2e-alice-${Date.now()}`), createTestUser(`e2e-bob-${Date.now()}`),
      createTestUser(`e2e-carol-${Date.now()}`), createTestUser(`e2e-david-${Date.now()}`),
      createTestUser(`e2e-emma-${Date.now()}`),
    ]);
    const personalBalances: [Awaited<ReturnType<typeof createTestUser>>, number][] = [
      [alice, 2_000_000], [bob, 1_200_000], [carol, 800_000], [david, 3_900_000], [emma, 1_450_000],
    ];
    expect(personalBalances.reduce((s, [, amt]) => s + amt, 0)).toBe(9_350_000);

    const groupId = uuidv4();
    createdGroupId = groupId;
    const { error: groupError } = await supabase.from("groups").insert({
      id: groupId, name: `ZZ_TEST_E2E_10M_${Date.now()}`, created_by: bob.userId,
      contribution_amount: 20_000, contribution_frequency: "weekly",
      start_date: new Date().toISOString().slice(0, 10), status: "active",
      current_cycle: 1, current_member_count: 2,
    });
    if (groupError) throw new Error(`Failed to create test group: ${groupError.message}`);

    const poolAccountId = uuidv4();
    const efAccountId = uuidv4();
    const { error: acctError } = await insertAccountsFixture([
      { id: poolAccountId, account_number: `ZZT${Date.now()}A`, account_type: "group_pool", owner_type: "group", owner_id: groupId, balance: 0, account_status: "active" },
      { id: efAccountId, account_number: `ZZT${Date.now()}B`, account_type: "group_emergency_fund", owner_type: "group", owner_id: groupId, balance: 0, account_status: "active" },
    ]);
    if (acctError) throw new Error(`Failed to create group pool/EF accounts: ${acctError.message}`);
    createdGroupAccountIds.push(poolAccountId, efAccountId);

    const suspense = await getSuspenseAccount();
    if (!suspense) throw new Error("suspense account not found");

    const before = await computePosition();

    // Personal balances.
    for (const [user, amount] of personalBalances) {
      const account = await getUserAccount(user.userId);
      if (!account) throw new Error(`Test user ${user.userId} has no user_main account`);
      createdUserAccountIds.push(account.id);
      await creditWithBackingTransaction(account.id, amount, "TEST — ₦10M scenario personal balance", user.userId);
    }

    // Group pool (Bob owns it all in this scenario, matching the ownership
    // test's independently-verified formula — 1 contribution, 1 owner).
    const [memberBob] = await Promise.all([
      supabase.from("group_members").insert({ group_id: groupId, user_id: bob.userId, role: "leader", status: "active" }).select("id").single(),
    ]);
    if (memberBob.error || !memberBob.data) throw new Error(`Failed to add Bob as group member: ${memberBob.error?.message}`);

    const contribTxId = uuidv4();
    const { error: contribTxError } = await supabase.from("transactions").insert({
      id: contribTxId, transaction_type: "contribution", status: "success", total_amount: 20_000,
      initiated_by: bob.userId, metadata: { group_id: groupId, cycle: 1, emergency_fund_amount: 600 },
    });
    if (contribTxError) throw new Error(`Failed to insert contribution transaction: ${contribTxError.message}`);
    const { data: contribRow, error: contribError } = await supabase.from("group_cycle_contributions").insert({
      group_id: groupId, cycle_number: 1, member_id: memberBob.data.id, user_id: bob.userId,
      status: "paid_on_time", paid_at: new Date().toISOString(), transaction_id: contribTxId,
    }).select("id").single();
    if (contribError || !contribRow) throw new Error(`Failed to insert group_cycle_contributions: ${contribError?.message}`);

    // Pool/EF balances for this scenario are round numbers (₦600,000 /
    // ₦18,000) representing an accumulated history, not literally derivable
    // from the single ₦19,400/₦600 contribution row just inserted above —
    // that row exists so getGroupPoolOwnership/getGroupEmergencyFundOwnership
    // have at least one real attribution record to work from; the bulk of
    // the round-number balance is topped up directly below, exactly the
    // same way the original audit's illustrative table described an
    // "accumulated over many cycles" pool, not a single-contribution one.
    await creditWithBackingTransaction(poolAccountId, 600_000, "TEST — ₦10M scenario group pool balance", bob.userId);
    await creditWithBackingTransaction(efAccountId, 18_000, "TEST — ₦10M scenario group EF balance", bob.userId);

    // Suspense — a real, unresolved customer-originated credit.
    await creditWithBackingTransaction(suspense.id, 32_000, "TEST — ₦10M scenario suspense (unresolved inbound credit)");

    const after = await computePosition();
    const delta = after.totalFloat - before.totalFloat;

    expect(delta).toBe(10_000_000);

    // Ties the whole scenario together: the ownership functions, run
    // against this exact ₦10M state, correctly attribute Bob's one real
    // contribution (pool ₦19,400 / EF ₦600) and — just as importantly —
    // correctly report the rest of the scripted round-number top-up
    // (pool ₦580,600 / EF ₦17,400) as unattributed rather than silently
    // assuming it belongs to Bob. That's the intended behavior here, not a
    // bug: this fixture creates a balance history no single contribution
    // record could honestly explain, and the function says so instead of
    // guessing — exactly the property tests/groupSavings/ownership-
    // attribution.test.ts already verifies in isolation, now shown holding
    // inside the full ₦10M scenario too.
    const poolOwnership = await getGroupPoolOwnership(groupId);
    expect(poolOwnership.members).toHaveLength(1);
    expect(poolOwnership.members[0].userId).toBe(bob.userId);
    expect(poolOwnership.members[0].amount).toBe(19_400);
    expect(poolOwnership.attributedTotal).toBe(19_400);
    expect(poolOwnership.unattributedAmount).toBe(600_000 - 19_400);

    // Unlike the pool's discrete per-cycle attribution, the EF uses
    // pro-rata-by-lifetime-contribution among KNOWN contributors (see
    // groupOwnership.ts's own header comment on why). Bob is the only
    // known contributor in this fixture, so he correctly owns 100% of the
    // EF balance (₦18,000) even though only ₦600 of that is his own
    // recorded skim — a real, disclosed characteristic of pro-rata
    // attribution with a single contributor, not a bug: SUM(shares) still
    // equals the balance exactly, and unattributedAmount is correctly 0
    // because there is no SECOND contributor for the remainder to be
    // withheld from. tests/groupSavings/ownership-attribution.test.ts
    // covers the multi-contributor case where the proportional split
    // actually differentiates between members.
    const efOwnership = await getGroupEmergencyFundOwnership(groupId);
    expect(efOwnership.members).toHaveLength(1);
    expect(efOwnership.members[0].userId).toBe(bob.userId);
    expect(efOwnership.members[0].lifetimeContribution).toBe(600);
    expect(efOwnership.members[0].shareAmount).toBe(18_000);
    expect(efOwnership.unattributedAmount).toBe(0);
    expect(efOwnership.invariantHolds).toBe(true);
  }, 120000);

  it("checkExternalPartnerBalance runs cleanly against this same live state (structural, not live-provider-verified — see external-partner-balance.test.ts)", async () => {
    const { runReconciliation } = await import("../../src/lib/reconciliation");
    const summary = await runReconciliation("external_partner_balance");
    expect(summary.status).toBe("completed");
  }, 30000);
});

describe("System-wide invariants — immutability and non-negative balances", () => {
  it("a real ledger_entries row cannot be UPDATEd, even via the service-role connection this backend itself uses", async () => {
    const user = await createTestUser(`e2e-immutability-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");

    await creditWithBackingTransaction(account.id, 100, "TEST — immutability check fixture", user.userId);
    const { data: entry } = await supabase.from("ledger_entries").select("id, amount").eq("account_id", account.id).order("created_at", { ascending: false }).limit(1).single();
    if (!entry) throw new Error("No ledger entry found to attempt mutation against");

    const { error: updateError } = await supabase.from("ledger_entries").update({ amount: 999999 }).eq("id", entry.id);
    expect(updateError).not.toBeNull();
    // Two independent layers. 1) The application credential (service_role) holds no UPDATE privilege on the ledger at all (migration 20261116120000).
    expect(updateError!.message).toMatch(/permission denied|immutable/);
    // 2) Even the database OWNER cannot edit a posted row: the immutability trigger (the original assertion, unchanged in substance).
    const ownerUpdate = ownerAttempt(`update public.ledger_entries set amount = 999999 where id = '${entry.id}'`);
    expect(ownerUpdate.error).not.toBeNull();
    expect(ownerUpdate.error!.message).toContain("immutable");

    // Confirm it genuinely didn't change.
    const { data: reread } = await supabase.from("ledger_entries").select("amount").eq("id", entry.id).single();
    expect(reread?.amount).toBe(100);
  }, 30000);

  it("a real ledger_entries row cannot be DELETEd", async () => {
    const user = await createTestUser(`e2e-immutability-del-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");

    await creditWithBackingTransaction(account.id, 100, "TEST — immutability delete check fixture", user.userId);
    const { data: entry } = await supabase.from("ledger_entries").select("id").eq("account_id", account.id).order("created_at", { ascending: false }).limit(1).single();
    if (!entry) throw new Error("No ledger entry found to attempt deletion against");

    const { error: deleteError } = await supabase.from("ledger_entries").delete().eq("id", entry.id);
    expect(deleteError).not.toBeNull();
    expect(deleteError!.message).toMatch(/permission denied|immutable/);                       // layer 1: no DELETE privilege for the application credential
    const ownerDelete = ownerAttempt(`delete from public.ledger_entries where id = '${entry.id}'`);   // layer 2: the immutability trigger refuses even the owner
    expect(ownerDelete.error).not.toBeNull();
    expect(ownerDelete.error!.message).toContain("immutable");

    const { data: stillThere } = await supabase.from("ledger_entries").select("id").eq("id", entry.id).maybeSingle();
    expect(stillThere).not.toBeNull();
  }, 30000);

  it("a debit exceeding the account's real balance is rejected atomically — the account balance is unchanged", async () => {
    const user = await createTestUser(`e2e-negative-balance-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");
    await creditWithBackingTransaction(account.id, 500, "TEST — negative balance attempt fixture", user.userId);

    const { data: before } = await supabase.from("accounts").select("balance").eq("id", account.id).single();
    expect(before?.balance).toBe(500);

    const debitTxId = uuidv4();
    await supabase.from("transactions").insert({ id: debitTxId, transaction_type: "withdrawal", status: "pending", total_amount: 999999, initiated_by: user.userId });

    await expect(
      debitAccount({ accountId: account.id, transactionId: debitTxId, amount: 999999, description: "TEST — should be rejected" })
    ).rejects.toThrow("Insufficient funds");

    const { data: after } = await supabase.from("accounts").select("balance").eq("id", account.id).single();
    expect(after?.balance).toBe(500); // unchanged — the rejected debit left no partial state
  }, 30000);
});
