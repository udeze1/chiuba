import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { transferBetweenAccounts, creditAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { runCrossAccountIntelligence, getNetworkContextForUser } from "../../src/lib/crossAccountIntelligence";

// Final Production Closure, item 4 — Cross-Account/Collusion Intelligence.
// Real Supabase, deterministic synthetic fixtures, no mocking.

async function fundedUser(label: string): Promise<{ user: TestUser; accountId: string }> {
  const user = await createTestUser(`crossacct-${label}-${Date.now()}`, { withPhone: true });
  const account = await getUserAccount(user.userId);
  const depositTx = await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 100000, status: "success", metadata: {} });
  await creditAccount({ accountId: account!.id, transactionId: depositTx.transaction.transactionId, amount: 100000, referenceType: "deposit" });
  return { user, accountId: account!.id };
}

async function realTransfer(senderAccountId: string, recipientAccountId: string, amount: number) {
  const tx = await insertIdempotentTransaction({
    transaction_type: "transfer", total_amount: amount, status: "pending",   // first-debit guard: money may only move under a PENDING transaction; it is marked successful after the movement is posted
    metadata: { sender_account_id: senderAccountId, recipient_account_id: recipientAccountId },
  });
  await transferBetweenAccounts({ senderAccountId, recipientAccountId, transactionId: tx.transaction.transactionId, amount });
  await supabase.from("transactions").update({ status: "success" }).eq("id", tx.transaction.transactionId).eq("status", "pending");
}

describe("Cross-Account / Collusion Intelligence", () => {
  it("shared_device_cluster: >=2 distinct users on the same device fingerprint are flagged", async () => {
    const fingerprint = `zz-test-fp-${Date.now()}`;
    const userA = await createTestUser(`crossacct-devA-${Date.now()}`, { withPhone: true });
    const userB = await createTestUser(`crossacct-devB-${Date.now()}`, { withPhone: true });

    await supabase.from("devices").insert([
      { user_id: userA.userId, device_fingerprint: fingerprint, trusted: true },
      { user_id: userB.userId, device_fingerprint: fingerprint, trusted: true },
    ]);

    const result = await runCrossAccountIntelligence();
    expect(result.success).toBe(true);

    const { data: signal } = await supabase
      .from("cross_account_signals")
      .select("related_user_ids, confidence")
      .eq("signal_type", "shared_device_cluster")
      .eq("primary_user_id", userA.userId)
      .maybeSingle();

    expect(signal).toBeTruthy();
    expect(signal!.related_user_ids).toContain(userB.userId);

    const ctx = await getNetworkContextForUser(userA.userId);
    expect(ctx.sharedDeviceCluster).toBe(true);
    expect(ctx.crossAccountLinks).toContain(userB.userId);
  });

  it("reciprocal_transfer_pair: a pair sending back and forth repeatedly is flagged", async () => {
    const a = await fundedUser("recipA");
    const b = await fundedUser("recipB");

    for (let i = 0; i < 3; i++) {
      await realTransfer(a.accountId, b.accountId, 1000);
      await realTransfer(b.accountId, a.accountId, 800);
    }

    const result = await runCrossAccountIntelligence();
    expect(result.success).toBe(true);

    const [userA, userB] = [a.user.userId, b.user.userId].sort();
    const { data: signal } = await supabase
      .from("cross_account_signals")
      .select("evidence")
      .eq("signal_type", "reciprocal_transfer_pair")
      .eq("primary_user_id", userA)
      .contains("related_user_ids", [userB])
      .maybeSingle();

    expect(signal).toBeTruthy();
    expect(signal!.evidence.a_to_b_count).toBeGreaterThanOrEqual(3);
    expect(signal!.evidence.b_to_a_count).toBeGreaterThanOrEqual(3);
  });

  it("does NOT flag a normal one-directional transfer relationship (no false positive)", async () => {
    const a = await fundedUser("oneway-sender");
    const b = await fundedUser("oneway-recipient");
    await realTransfer(a.accountId, b.accountId, 2000); // one direction only, well below threshold

    await runCrossAccountIntelligence();

    const { data: signal } = await supabase
      .from("cross_account_signals")
      .select("id")
      .eq("signal_type", "reciprocal_transfer_pair")
      .or(`primary_user_id.eq.${a.user.userId},primary_user_id.eq.${b.user.userId}`)
      .maybeSingle();
    expect(signal).toBeNull();
  });

  it("fan_concentration: one account transferring to an unusually large number of distinct recipients is flagged", async () => {
    const hub = await fundedUser("fanhub");
    const recipients: string[] = [];
    for (let i = 0; i < 9; i++) {
      const r = await fundedUser(`fanleaf-${i}`);
      recipients.push(r.user.userId);
      await realTransfer(hub.accountId, r.accountId, 500);
    }

    const result = await runCrossAccountIntelligence();
    expect(result.success).toBe(true);

    const { data: signal } = await supabase
      .from("cross_account_signals")
      .select("evidence")
      .eq("signal_type", "fan_concentration")
      .eq("primary_user_id", hub.user.userId)
      .maybeSingle();

    expect(signal).toBeTruthy();
    expect(signal!.evidence.direction).toBe("fan_out");
    expect(signal!.evidence.counterparty_count).toBeGreaterThanOrEqual(8);
  });

  it("is idempotent — re-running the same day does not duplicate signal rows", async () => {
    const fingerprint = `zz-test-fp-idem-${Date.now()}`;
    const userA = await createTestUser(`crossacct-idemA-${Date.now()}`, { withPhone: true });
    const userB = await createTestUser(`crossacct-idemB-${Date.now()}`, { withPhone: true });
    await supabase.from("devices").insert([
      { user_id: userA.userId, device_fingerprint: fingerprint, trusted: true },
      { user_id: userB.userId, device_fingerprint: fingerprint, trusted: true },
    ]);

    await runCrossAccountIntelligence();
    await runCrossAccountIntelligence();

    const { count } = await supabase
      .from("cross_account_signals")
      .select("id", { count: "exact", head: true })
      .eq("signal_type", "shared_device_cluster")
      .eq("primary_user_id", userA.userId);
    expect(count).toBe(1);
  });
});
