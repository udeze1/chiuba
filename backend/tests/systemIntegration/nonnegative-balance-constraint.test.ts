import { describe, it, expect } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { ownerAttempt } from "../helpers/financialFixtures";
import { creditAccount, debitAccount, chargePlatformExpense } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { getChiubaOperatingAccount } from "../../src/lib/platformAccounts";

// Production Financial Integrity — DB Balance Constraint (2026-08-20).
//
// Investigation via direct live-database introspection
// (`supabase db query --linked` against pg_constraint) confirmed no CHECK
// constraint existed on accounts.balance at all prior to this pass — the
// non-negative guarantee rested entirely on application/RPC-level checks.
// A live query also confirmed exactly one negative-balance account existed
// (chiuba_operating, -₦45,068 — the intended, by-design state) and zero
// customer-facing accounts were negative. Added
// accounts_customer_balance_nonnegative: CHECK (account_type =
// 'chiuba_operating' OR balance >= 0) — verified against live data (zero
// violating rows) before applying.
//
// This suite proves two DIFFERENT things, deliberately kept separate:
//   1. The pre-existing application/RPC layer (process_ledger_debit's own
//      "Insufficient funds" check) still works normally — it always did.
//   2. The NEW database-level constraint independently blocks a write that
//      bypasses the RPC layer entirely (a raw UPDATE) — this is the actual
//      new guarantee this pass adds, and the only way to prove it is to
//      test it in isolation from the application check that would
//      otherwise mask its absence.

async function creditWithBackingTransaction(accountId: string, amount: number, description: string, initiatedBy?: string): Promise<void> {
  const transactionId = uuidv4();
  const { error: txError } = await supabase.from("transactions").insert({
    id: transactionId, transaction_type: "deposit", status: "success", total_amount: amount,
    initiated_by: initiatedBy ?? null, metadata: { test: "nonnegative-balance-constraint" },
  });
  if (txError) throw new Error(`Failed to insert backing transaction: ${txError.message}`);
  await creditAccount({ accountId, transactionId, amount, description });
}

describe("Non-negative balance — application layer (process_ledger_debit)", () => {
  it("TEST A: a debit exactly equal to the balance succeeds, leaving exactly ₦0", async () => {
    const user = await createTestUser(`nonneg-a-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");
    await creditWithBackingTransaction(account.id, 10_000, "TEST fixture — TEST A", user.userId);

    const debitTxId = uuidv4();
    await supabase.from("transactions").insert({ id: debitTxId, transaction_type: "withdrawal", status: "pending", total_amount: 10_000, initiated_by: user.userId });
    const result = await debitAccount({ accountId: account.id, transactionId: debitTxId, amount: 10_000, description: "TEST A — full debit to zero" });

    expect(result.balanceAfter).toBe(0);
    const { data: after } = await supabase.from("accounts").select("balance").eq("id", account.id).single();
    expect(after?.balance).toBe(0);
  }, 30000);

  it("TEST D: a valid partial debit works normally", async () => {
    const user = await createTestUser(`nonneg-d-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");
    await creditWithBackingTransaction(account.id, 10_000, "TEST fixture — TEST D", user.userId);

    const debitTxId = uuidv4();
    await supabase.from("transactions").insert({ id: debitTxId, transaction_type: "withdrawal", status: "pending", total_amount: 3_000, initiated_by: user.userId });
    const result = await debitAccount({ accountId: account.id, transactionId: debitTxId, amount: 3_000, description: "TEST D — normal partial debit" });

    expect(result.balanceBefore).toBe(10_000);
    expect(result.balanceAfter).toBe(7_000);
  }, 30000);

  it("TEST B: a debit of ₦1 more than the balance is rejected, balance unchanged, no ledger entry created", async () => {
    const user = await createTestUser(`nonneg-b-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");
    await creditWithBackingTransaction(account.id, 10_000, "TEST fixture — TEST B", user.userId);

    const { count: entriesBefore } = await supabase.from("ledger_entries").select("id", { count: "exact", head: true }).eq("account_id", account.id);

    const debitTxId = uuidv4();
    await supabase.from("transactions").insert({ id: debitTxId, transaction_type: "withdrawal", status: "pending", total_amount: 10_001, initiated_by: user.userId });
    await expect(
      debitAccount({ accountId: account.id, transactionId: debitTxId, amount: 10_001, description: "TEST B — should be rejected" })
    ).rejects.toThrow("Insufficient funds");

    const { data: after } = await supabase.from("accounts").select("balance").eq("id", account.id).single();
    expect(after?.balance).toBe(10_000); // unchanged

    const { count: entriesAfter } = await supabase.from("ledger_entries").select("id", { count: "exact", head: true }).eq("account_id", account.id);
    expect(entriesAfter).toBe(entriesBefore); // no partial ledger state — the rejected attempt wrote nothing
  }, 30000);

  it("TEST C: any positive debit against a ₦0 balance is rejected", async () => {
    const user = await createTestUser(`nonneg-c-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");
    // Fresh account — balance is already 0 by construction (createTestUser
    // creates the account with no credit).
    const { data: initial } = await supabase.from("accounts").select("balance").eq("id", account.id).single();
    expect(initial?.balance).toBe(0);

    const debitTxId = uuidv4();
    await supabase.from("transactions").insert({ id: debitTxId, transaction_type: "withdrawal", status: "pending", total_amount: 1, initiated_by: user.userId });
    await expect(
      debitAccount({ accountId: account.id, transactionId: debitTxId, amount: 1, description: "TEST C — should be rejected against zero balance" })
    ).rejects.toThrow("Insufficient funds");

    const { data: after } = await supabase.from("accounts").select("balance").eq("id", account.id).single();
    expect(after?.balance).toBe(0);
  }, 30000);
});

describe("Non-negative balance — database layer (the actual new guarantee)", () => {
  it("a raw UPDATE that bypasses every RPC/application check is independently rejected by the database constraint", async () => {
    const user = await createTestUser(`nonneg-dbcheck-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");
    await creditWithBackingTransaction(account.id, 500, "TEST fixture — DB constraint bypass check", user.userId);

    // Deliberately NOT going through debitAccount()/process_ledger_debit —
    // this is exactly the scenario the application-level check cannot
    // protect against (a bug elsewhere, a manual/ad hoc admin query, a
    // future code path that forgets to use the RPC). Before this pass,
    // this would have silently succeeded.
    // Since migration 20261116120000 the application credential can no longer write accounts.balance at all (refused by privilege, before any constraint is evaluated).
    const credentialAttempt = await supabase.from("accounts").update({ balance: -1 }).eq("id", account.id);
    expect(credentialAttempt.error).not.toBeNull();
    expect(credentialAttempt.error!.message).toMatch(/permission denied/);
    // The constraint this test is about must still hold against the one party that CAN write the table, the database owner (the original assertion, unchanged).
    const { error: updateError } = ownerAttempt(`update public.accounts set balance = -1 where id = '${account.id}'`);
    expect(updateError).not.toBeNull();
    expect(updateError!.message).toMatch(/accounts_customer_balance_nonnegative|violates check constraint/);

    const { data: after } = await supabase.from("accounts").select("balance").eq("id", account.id).single();
    expect(after?.balance).toBe(500); // unchanged — the constraint rejected the write entirely
  }, 30000);

  it("balance = 0 is explicitly valid at the database level (not just >0)", async () => {
    // No raw balance manipulation needed to prove this — every fresh
    // account is created with balance = 0 (see create_user_onboarding),
    // and that insert already had to satisfy this exact constraint. If
    // zero were rejected, createTestUser() itself would already be failing
    // every other test in this file.
    const user = await createTestUser(`nonneg-zero-valid-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");
    expect(account.balance).toBe(0);
  }, 30000);

  it("TEST E: chiuba_operating's legitimate negative-balance behavior is unaffected by the new constraint", async () => {
    // Through the REAL RPC (process_platform_expense via chargePlatformExpense)
    // — never a raw balance manipulation on this real, singleton production
    // account, even in a test, per CLAUDE.md's own "no direct balance
    // manipulation" principle. This is the actual legitimate path
    // chiuba_operating goes further negative in production (referral
    // rewards, chargeback refunds) — proving the new constraint's exemption
    // clause doesn't block it, using real, ledger-traceable money movement.
    const operating = await getChiubaOperatingAccount();
    if (!operating) throw new Error("chiuba_operating account not found");
    const recipient = await createTestUser(`nonneg-e-recipient-${Date.now()}`);
    const recipientAccount = await getUserAccount(recipient.userId);
    if (!recipientAccount) throw new Error("Test recipient has no user_main account");

    const { data: before } = await supabase.from("accounts").select("balance").eq("id", operating.id).single();
    const beforeBalance = before?.balance ?? 0;

    const expenseTxId = uuidv4();
    await supabase.from("transactions").insert({
      // "refund" (a chargeback refund: an obligation to a customer, always honoured). A "reward" is optional spending and, since D-MF-29, is refused until a founder-approved floor and budget exist; the assertions below are unchanged.
      id: expenseTxId, transaction_type: "refund", status: "success", total_amount: 1,
      initiated_by: recipient.userId, metadata: { test: "nonnegative-balance-constraint-TEST-E" },
    });
    const result = await chargePlatformExpense({
      operatingAccountId: operating.id, recipientAccountId: recipientAccount.id,
      transactionId: expenseTxId, amount: 1, description: "TEST E — chiuba_operating unaffected by new constraint",
    });

    expect(result.operatingBalanceAfter).toBe(beforeBalance - 1);
    const { data: after } = await supabase.from("accounts").select("balance").eq("id", operating.id).single();
    expect(after?.balance).toBe(beforeBalance - 1);
  }, 30000);
});
