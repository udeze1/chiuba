import { describe, it, expect } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { insertAccountsFixture, deleteAccountsFixture } from "../helpers/financialFixtures";
import { createTestUser } from "../helpers/testUser";
import { computePosition as computePositionRaw, CUSTOMER_FLOAT_ACCOUNT_TYPES } from "../../src/lib/treasury";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { getChiubaOperatingAccount, getMfbMirrorAccount, getSuspenseAccount } from "../../src/lib/platformAccounts";

// Production Ledger Remediation (2026-08-20), Workstream 1 — regression
// coverage for two real bugs found and fixed in treasury.ts's
// computePosition(): (1) no account_type filter, silently including
// chiuba_operating and mfb_mirror in customer float; (2) a bare,
// unpaginated PostgREST select capping at 1000 rows, silently undercounting
// totalFloat by ~83% against the live environment's real 5,768+ active
// customer-float accounts — found live by this very test suite's first
// draft, not by code review.
//
// This suite runs against the live Supabase project alongside CHiUBA's real
// production and historical test data (see tests/setup.ts) — including
// whatever concurrent real activity may be happening at the same time. The
// account-type inclusion/exclusion tests below deliberately do NOT assert
// on computePosition()'s aggregate totalFloat before/after a credit (an
// earlier draft did, and was genuinely flaky: a concurrent real money
// movement elsewhere in the live system during the measurement window
// changed the delta unrelated to this test's own action). Instead they ask
// the exact same filter real production code uses, scoped to one specific,
// freshly-created account — deterministic and immune to concurrent activity
// elsewhere, while still exercising the real query against the real database.

async function isAccountIncludedInCustomerFloat(accountId: string): Promise<boolean> {
  const { data } = await supabase
    .from("accounts")
    .select("id")
    .eq("account_status", "active")
    .in("account_type", CUSTOMER_FLOAT_ACCOUNT_TYPES)
    .eq("id", accountId)
    .maybeSingle();
  return !!data;
}

describe("Treasury — customer float account-type inclusion (per-account, concurrency-safe)", () => {
  it("includes user_main", async () => {
    const user = await createTestUser(`treasury-float-user-${Date.now()}`);
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no user_main account");
    expect(await isAccountIncludedInCustomerFloat(account.id)).toBe(true);
  }, 30000);

  it("includes group_pool and group_emergency_fund", async () => {
    const user = await createTestUser(`treasury-float-group-${Date.now()}`);
    const groupId = uuidv4();
    const { error: groupError } = await supabase.from("groups").insert({
      id: groupId, name: `ZZ_TEST_TREASURY_FLOAT_${Date.now()}`, created_by: user.userId,
      contribution_amount: 1000, contribution_frequency: "weekly",
      start_date: new Date().toISOString().slice(0, 10), status: "forming",
      current_cycle: 1, current_member_count: 1,
    });
    if (groupError) throw new Error(`Failed to create test group: ${groupError.message}`);

    // A plain groups-table insert does not create pool/EF accounts — those
    // normally come from the create_group_with_pool RPC. Created directly
    // here since this test only needs real accounts.account_type rows to
    // exist, not the full group-creation flow (already covered elsewhere).
    const poolAccountId = uuidv4();
    const efAccountId = uuidv4();
    const { error: acctError } = await insertAccountsFixture([
      { id: poolAccountId, account_number: `ZZT${Date.now()}1`, account_type: "group_pool", owner_type: "group", owner_id: groupId, balance: 0, account_status: "active" },
      { id: efAccountId, account_number: `ZZT${Date.now()}2`, account_type: "group_emergency_fund", owner_type: "group", owner_id: groupId, balance: 0, account_status: "active" },
    ]);
    if (acctError) throw new Error(`Failed to create test pool/EF accounts: ${acctError.message}`);

    try {
      expect(await isAccountIncludedInCustomerFloat(poolAccountId)).toBe(true);
      expect(await isAccountIncludedInCustomerFloat(efAccountId)).toBe(true);
    } finally {
      await deleteAccountsFixture([poolAccountId, efAccountId]);
      await supabase.from("groups").delete().eq("id", groupId);
    }
  }, 30000);

  it("includes suspense", async () => {
    const suspense = await getSuspenseAccount();
    if (!suspense) throw new Error("suspense account not found — cannot run this regression test");
    expect(await isAccountIncludedInCustomerFloat(suspense.id)).toBe(true);
  }, 30000);

  it("EXCLUDES chiuba_operating", async () => {
    const operating = await getChiubaOperatingAccount();
    if (!operating) throw new Error("chiuba_operating account not found — cannot run this regression test");
    expect(await isAccountIncludedInCustomerFloat(operating.id)).toBe(false);
  }, 30000);

  it("EXCLUDES mfb_mirror", async () => {
    const mirror = await getMfbMirrorAccount();
    if (!mirror) throw new Error("mfb_mirror account not found — cannot run this regression test");
    expect(await isAccountIncludedInCustomerFloat(mirror.id)).toBe(false);
  }, 30000);
});

describe("Treasury — computePosition() pagination (the more severe bug)", () => {
  it("does not silently truncate at 1000 rows: the live environment genuinely has >1000 matching accounts, and computePosition()'s totalFloat matches an independently-paginated true sum", async () => {
    // Confirms the scenario that actually broke the naive unpaginated query
    // is real in this environment right now, not hypothetical.
    const { count } = await supabase
      .from("accounts")
      .select("id", { count: "exact", head: true })
      .eq("account_status", "active")
      .in("account_type", CUSTOMER_FLOAT_ACCOUNT_TYPES);
    expect(count ?? 0).toBeGreaterThan(1000);

    // Independently reproduce the correct paginated sum in the test itself
    // (not by calling treasury.ts's own helper — that would just be testing
    // the fix against itself) and compare against computePosition()'s
    // result. A small tolerance accounts for the live database's own
    // concurrent activity between the two reads (this is a shared
    // production-like environment, not an isolated sandbox) — the
    // regression this test guards against is an ~83% undercount, so any
    // reasonable tolerance well below that would still catch a real
    // reintroduction of the bug.
    let independentTotal = 0;
    const PAGE_SIZE = 1000;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data } = await supabase
        .from("accounts").select("balance").eq("account_status", "active")
        .in("account_type", CUSTOMER_FLOAT_ACCOUNT_TYPES)
        .range(offset, offset + PAGE_SIZE - 1);
      for (const row of data ?? []) independentTotal += row.balance ?? 0;
      if (!data || data.length < PAGE_SIZE) break;
    }

    const pos = await computePositionRaw();
    const variance = Math.abs(pos.totalFloat - independentTotal);
    // Tolerance is generous relative to normal test-fixture-scale amounts
    // but tiny relative to the ~83% (millions of naira) the bug caused.
    expect(variance).toBeLessThan(100_000);
  }, 60000);
});
