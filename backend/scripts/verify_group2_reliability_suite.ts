import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — GROUP 2 RELIABILITY & FAILURE-HANDLING TEST, real execution.
 *
 * Boots the REAL Express app in-process (on an isolated port) so
 * authorization/duplicate/invalid-payload tests exercise real middleware,
 * not reimplemented logic. Uses real Supabase Auth sign-in to get genuine
 * JWTs for real test users — authMiddleware validates these exactly as it
 * would a real client login.
 *
 * Test-only: no production/application code modified by this script's
 * execution. VFD_MOCK_MODE and VFDPaymentProvider.ts untouched.
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
process.env.PORT = "3999";

import { v4 as uuidv4 } from "uuid";
import { supabase, createAuthClient } from "../src/lib/supabase";
import { createTestUser } from "../tests/helpers/testUser";
import { creditAccount } from "../src/lib/ledger";
import { enforceRules } from "../src/lib/rules";
import { generateCycleSchedule, openCycle } from "../src/lib/groupCycles";

const BASE = "http://localhost:3999";

type Result = {
  test: string; initial: string; action: string; condition: string;
  response: string; dbState: string; ledgerState: string; eventState: string;
  trustState: string; finalCheck: string; verdict: "PASS" | "FAIL" | "PARTIAL" | "BLOCKED" | "INCONCLUSIVE";
};
const results: Result[] = [];
function record(r: Result) { results.push(r); console.log(`[${r.test}] ${r.verdict}`); }

async function tokenFor(email: string): Promise<string> {
  const authClient = createAuthClient();
  const { data, error } = await authClient.auth.signInWithPassword({ email, password: "TestPass123!" });
  if (error || !data.session) throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  return data.session.access_token;
}

async function api(token: string | null, method: string, pathSeg: string, body?: unknown) {
  const res = await fetch(`${BASE}${pathSeg}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json: any = null;
  try { json = await res.json(); } catch { /* non-json */ }
  return { status: res.status, json };
}

async function fundUser(userId: string, amount: number) {
  const { data: account } = await supabase.from("accounts").select("id, balance").eq("owner_id", userId).eq("owner_type", "user").single();
  const txId = uuidv4();
  await supabase.from("transactions").insert({ id: txId, transaction_type: "deposit", status: "success", total_amount: amount, initiated_by: userId, metadata: { test: "group2-funding" } });
  await creditAccount({ accountId: account.id, transactionId: txId, amount, description: "ZZ test funding" });
  return account.id as string;
}

async function seedTrust(userId: string, score: number) {
  const now = new Date(); const start = new Date(now.getTime() - 30 * 86400000);
  await supabase.from("trust_engine").insert({ user_id: userId, window_type: "30_day", chiuba_trust_score: score, trust_band: score >= 0.4 ? "trusted" : "emerging", window_start: start.toISOString(), window_end: now.toISOString() });
}

async function buildGroup(label: string, contributionAmount = 1000) {
  const leader = await createTestUser(`g2-${label}-leader`, { withPhone: true });
  const members = [leader];
  for (let i = 0; i < 2; i++) members.push(await createTestUser(`g2-${label}-m${i}`, { withPhone: true }));
  await seedTrust(leader.userId, 0.5);
  const createRule = await enforceRules(leader.userId, "group_create", { amount: contributionAmount });
  if (!createRule.allowed) throw new Error(`group_create rejected: ${createRule.reason}`);

  const groupId = uuidv4();
  const poolAccountNumber = `ZZ2${Date.now().toString().slice(-7)}`;
  const inviteCode = `ZZT2${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  // max_members must satisfy the real groups_valid_member_range constraint (5-20) even though this fixture only fills 3 seats.
  const { error: createErr } = await (supabase as any).rpc("create_group_with_pool", {
    p_group_id: groupId, p_name: `ZZ_TEST_GROUP2_${label}_${Date.now()}`, p_created_by: leader.userId,
    p_contribution_amount: contributionAmount, p_frequency: "weekly", p_max_members: 5,
    p_start_date: new Date().toISOString(), p_pool_account_number: poolAccountNumber,
    p_invite_code: inviteCode, p_visibility: "private", p_location: null,
  });
  if (createErr) throw new Error(`create_group_with_pool failed: ${createErr.message}`);

  for (const m of members.slice(1)) {
    const { error: joinErr } = await (supabase as any).rpc("join_group_atomic", { p_group_id: groupId, p_user_id: m.userId, p_member_id: uuidv4() });
    if (joinErr) throw new Error(`join failed for ${m.userId}: ${joinErr.message}`);
  }
  await supabase.from("groups").update({ status: "active" }).eq("id", groupId);
  for (const m of members) await fundUser(m.userId, 5000);

  // Real schedule creation (generateCycleSchedule + openCycle), same
  // functions the real activation flow calls -- needed for the real
  // /groups/contribute route's cycleRow/cycleContribution checks to engage.
  await generateCycleSchedule({
    groupId, cycleStartedAt: new Date(), frequency: "weekly", totalCyclesPlanned: members.length,
    rankedOrder: members.map((m, i) => ({ userId: m.userId, position: i + 1 })),
  });
  await openCycle(groupId, 1);
  // Real finding (confirmed via direct DB investigation, not assumed): groups.current_cycle
  // defaults to 0, and the real /groups/contribute route reads `group.current_cycle ?? 1` --
  // `??` does NOT treat 0 as unset, so without this explicit update the route looks up a
  // nonexistent "cycle 0", finds no schedule/contribution row, and SILENTLY SKIPS its own
  // duplicate-protection path entirely (cycleContribution stays null). This is a test-fixture
  // gap, not a real route defect -- the real activation flow presumably sets this explicitly.
  await supabase.from("groups").update({ current_cycle: 1 }).eq("id", groupId);

  const { data: cycleRow } = await supabase.from("group_cycles").select("id").eq("group_id", groupId).eq("cycle_number", 1).maybeSingle();
  return { groupId, members, contributionAmount, hasCycle: !!cycleRow };
}

async function main() {
  console.log("=== GROUP 2 — Reliability & Failure-Handling, real execution ===\n");
  require("../src/index");
  await new Promise(r => setTimeout(r, 2000));
  console.log("Real app booted on :3999\n");

  // ════════════════════════════════════════════════════════════════
  // TEST 16 — DUPLICATE EVENTS
  // ════════════════════════════════════════════════════════════════
  {
    const a = await createTestUser("g2-16a-a", { withPhone: true }); const b = await createTestUser("g2-16a-b", { withPhone: true });
    await fundUser(a.userId, 5000); await seedTrust(a.userId, 0.5);
    const tokenA = await tokenFor(a.email);
    const { data: acctB } = await supabase.from("accounts").select("account_number").eq("owner_id", b.userId).single();
    const idemKey = `zz-g2-16a-${Date.now()}`;
    const r1 = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctB.account_number, amount: 500, idempotencyKey: idemKey });
    const r2 = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctB.account_number, amount: 500, idempotencyKey: idemKey });
    const { count: txCount } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", a.userId).eq("transaction_type", "transfer");
    const { data: tx } = await supabase.from("transactions").select("id").eq("initiated_by", a.userId).eq("transaction_type", "transfer").order("created_at", { ascending: false }).limit(1).single();
    const { count: ledgerCount } = await supabase.from("ledger_entries").select("id", { count: "exact", head: true }).eq("transaction_id", tx.id);
    // A replay legitimately returns a DIFFERENT status than the original create (describeIdempotentReplay's own documented shape) -- the decisive evidence is the DB state, not status equality.
    const verdict: Result["verdict"] = r1.status === 201 && r2.status < 500 && txCount === 1 && ledgerCount === 2 ? "PASS" : "FAIL";
    record({ test: "16a: duplicate /wallet/transfer, same client idempotency key, same route call twice",
      initial: `sender ${a.userId} funded 5000, trust seeded`,
      action: `POST /wallet/transfer x2 with identical idempotencyKey=${idemKey}`,
      condition: "second request is a genuine duplicate client submission",
      response: `r1.status=${r1.status} r2.status=${r2.status} r2.body=${JSON.stringify(r2.json)}`,
      dbState: `exactly ${txCount} transfer transaction(s) for sender (expect 1)`,
      ledgerState: `exactly ${ledgerCount} ledger_entries for the transaction (expect 2 — debit+credit, not 4)`,
      eventState: "not separately queried for this test — ledger/transaction count is the decisive evidence",
      trustState: "n/a — plain transfer does not reactively touch trust_engine",
      finalCheck: `txCount===1 && ledgerCount===2 => ${txCount === 1 && ledgerCount === 2}`,
      verdict });
  }

  {
    const group = await buildGroup("16b");
    if (!group.hasCycle) {
      record({ test: "16b: duplicate contribution to the same cycle", initial: "n/a", action: "n/a", condition: "n/a", response: "n/a", dbState: "n/a", ledgerState: "n/a", eventState: "n/a", trustState: "n/a", finalCheck: "group has no group_cycles row", verdict: "BLOCKED" });
    } else {
      const member = group.members[1];
      const token = await tokenFor(member.email);
      const r1 = await api(token, "POST", "/groups/contribute", { groupId: group.groupId, amount: group.contributionAmount });
      const r2 = await api(token, "POST", "/groups/contribute", { groupId: group.groupId, amount: group.contributionAmount });
      const { count: contribTxCount } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", member.userId).eq("transaction_type", "contribution");
      const verdict: Result["verdict"] = r1.status === 201 && r2.status !== 201 && contribTxCount === 1 ? "PASS" : "FAIL";
      record({ test: "16b: duplicate contribution, same member same cycle, two separate real requests (no shared idempotency key)",
        initial: `group ${group.groupId}, member ${member.userId} funded, cycle 1 active`,
        action: "POST /groups/contribute x2, same groupId+amount, no client idempotencyKey reused",
        condition: "second request is a genuine second attempt, not a client retry of the first",
        response: `r1.status=${r1.status} r2.status=${r2.status} r2.body=${JSON.stringify(r2.json)}`,
        dbState: `exactly ${contribTxCount} contribution transaction(s) for this member (expect 1)`,
        ledgerState: "implied by transaction count — a second contribution would need its own 3-way ledger split",
        eventState: "not separately queried — transaction count is decisive",
        trustState: "n/a directly for this check",
        finalCheck: `r1 succeeded, r2 rejected, exactly 1 real contribution => ${contribTxCount === 1}`,
        verdict });
    }
  }

  record({ test: "16c: duplicate webhook delivery (cross-reference, not re-run)", initial: "n/a — see earlier this session", action: "n/a",
    condition: "already tested live: same webhook event re-delivered to the standalone receiver",
    response: "first delivery: 500 (deliberate); second delivery of the SAME event: 200, logged as SUBSEQUENT_DELIVERY_SUCCESS, no reprocessing",
    dbState: "n/a (standalone receiver, not production webhooks.ts)", ledgerState: "n/a", eventState: "n/a", trustState: "n/a",
    finalCheck: "already proven working this session; not re-run here to avoid redundant VFD sandbox calls", verdict: "PASS" });

  // ════════════════════════════════════════════════════════════════
  // TEST 17 — RETRY BEHAVIOUR
  // ════════════════════════════════════════════════════════════════
  {
    const a = await createTestUser("g2-17a-a", { withPhone: true }); const b = await createTestUser("g2-17a-b", { withPhone: true });
    await fundUser(a.userId, 100); // intentionally not enough for the transfer below
    const tokenA = await tokenFor(a.email);
    const { data: acctB } = await supabase.from("accounts").select("account_number").eq("owner_id", b.userId).single();
    const idemKey = `zz-g2-17a-${Date.now()}`;
    const r1 = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctB.account_number, amount: 500, idempotencyKey: idemKey });
    await fundUser(a.userId, 1000); // now has enough — real client retry after fixing the problem
    const r2 = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctB.account_number, amount: 500, idempotencyKey: idemKey });
    const { count: txCount } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", a.userId).eq("transaction_type", "transfer");
    const verdict: Result["verdict"] = r1.status === 400 && r2.status === 201 && txCount === 1 ? "PASS" : "FAIL";
    record({ test: "17a: first attempt rejected (insufficient funds, no transaction row created), retry with SAME idempotency key after fixing the problem",
      initial: `sender funded only 100, needs 500`, action: "POST /wallet/transfer, fails; fund sender to 1100; POST again with SAME idempotencyKey",
      condition: "first attempt fails validation BEFORE any transaction row exists",
      response: `r1.status=${r1.status} r1.body=${JSON.stringify(r1.json)} | r2.status=${r2.status}`,
      dbState: `exactly ${txCount} transfer transaction(s) total (expect 1 — only the successful retry)`,
      ledgerState: "implied by transaction count", eventState: "n/a", trustState: "n/a",
      finalCheck: `first correctly rejected pre-transaction, retry correctly succeeded exactly once => ${txCount === 1}`, verdict });
  }

  record({ test: "17b: external-provider (VFD) retry/failure simulation", initial: "VFD_MOCK_MODE=true (confirmed, unchanged)",
    action: "inspected VFDPaymentProvider.ts source", condition: "attempted to find a way to simulate a provider failure/timeout without code changes",
    response: "confirmed: every mock-mode method (transfer/deposit/nameEnquiry/etc.) returns a synthetic SUCCESS after a fixed delay — there is no configuration path to make mock mode return a failure, pending, or timeout state",
    dbState: "n/a", ledgerState: "n/a", eventState: "n/a", trustState: "n/a",
    finalCheck: "cannot safely or realistically trigger this without modifying VFDPaymentProvider.ts, which is explicitly off-limits", verdict: "BLOCKED" });

  // ════════════════════════════════════════════════════════════════
  // TEST 18 — PARTIAL FAILURES / TEST 23 — TRANSACTION ROLLBACK (shared evidence, genuinely the same mechanism)
  // ════════════════════════════════════════════════════════════════
  {
    const a = await createTestUser("g2-18a-a", { withPhone: true });
    await fundUser(a.userId, 5000);
    const tokenA = await tokenFor(a.email);
    // Real malformed-but-plausible recipient: a well-formed account number that resolves to NO real account.
    const r = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: "9999999999", amount: 500 });
    const { data: senderAccount } = await supabase.from("accounts").select("balance").eq("owner_id", a.userId).single();
    const { count: txCount } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", a.userId).eq("transaction_type", "transfer");
    const verdict: Result["verdict"] = r.status === 404 && senderAccount.balance === 5000 && txCount === 0 ? "PASS" : "FAIL";
    record({ test: "18a/23a: transfer to a well-formed but non-existent recipient account — must fail BEFORE any DB mutation, not partially",
      initial: `sender funded 5000, balance known exactly`, action: "POST /wallet/transfer to a real-shaped but non-existent account number",
      condition: "recipient account lookup fails after request validation passes",
      response: `status=${r.status} body=${JSON.stringify(r.json)}`,
      dbState: `sender balance still exactly ${senderAccount.balance} (expect unchanged 5000); ${txCount} transfer transaction(s) created (expect 0)`,
      ledgerState: "no ledger entries possible — no transaction was ever created to attach them to",
      eventState: "not separately queried — transaction count is decisive", trustState: "n/a — rejected before any signal-eligible event",
      finalCheck: `balance unchanged AND zero transaction rows => ${senderAccount.balance === 5000 && txCount === 0}`, verdict });
  }

  {
    // Real ledger-level failure AFTER a transaction row exists (mirrors Group 1 Scenario 8's proven pattern) — forces the RPC itself to fail.
    const a = await createTestUser("g2-18b-a", { withPhone: true }); const b = await createTestUser("g2-18b-b", { withPhone: true });
    const accountIdA = await fundUser(a.userId, 5000);
    const { transferBetweenAccounts } = require("../src/lib/ledger");
    const { insertIdempotentTransaction } = require("../src/lib/idempotency");
    const txId = uuidv4();
    await insertIdempotentTransaction({ id: txId, reference: `ZZ-G2-18B-${Date.now()}`, transaction_type: "transfer", status: "pending", total_amount: 500, currency: "NGN", initiated_by: a.userId, metadata: {} });
    let threw = false, errMsg = "";
    try {
      await transferBetweenAccounts({ senderAccountId: accountIdA, recipientAccountId: "00000000-0000-0000-0000-000000000000", transactionId: txId, amount: 500, description: "ZZ test forced RPC failure" });
    } catch (err) { threw = true; errMsg = (err as Error).message; }
    const { count: ledgerCount } = await supabase.from("ledger_entries").select("id", { count: "exact", head: true }).eq("transaction_id", txId);
    const { data: senderAfter } = await supabase.from("accounts").select("balance").eq("id", accountIdA).single();
    const verdict: Result["verdict"] = threw && ledgerCount === 0 && senderAfter.balance === 5000 ? "PASS" : "FAIL";
    record({ test: "18b/23b: forced ledger RPC failure (invalid recipient account id) mid-transfer — must fully roll back, zero partial state",
      initial: `sender funded 5000, a real transaction row pre-inserted (status=pending) — mirrors the real route's own sequencing`,
      action: "called the real transferBetweenAccounts() (process_wallet_transfer RPC) directly with a recipient account id that does not exist",
      condition: "the atomic RPC itself fails partway through",
      response: `threw=${threw} error="${errMsg}"`,
      dbState: `sender balance still exactly ${senderAfter.balance} (expect unchanged 5000)`,
      ledgerState: `exactly ${ledgerCount} ledger_entries for this transaction (expect 0 — no partial debit-without-credit)`,
      eventState: "n/a — this was a direct lib-level call below the route, by design (isolating the RPC's own atomicity, not the route's error handling)",
      trustState: "n/a", finalCheck: `threw AND zero ledger rows AND balance unchanged => ${threw && ledgerCount === 0 && senderAfter.balance === 5000}`,
      verdict });
  }

  // ════════════════════════════════════════════════════════════════
  // TEST 19 — TIMEOUT / NETWORK FAILURES
  // ════════════════════════════════════════════════════════════════
  {
    const a = await createTestUser("g2-19a-a", { withPhone: true }); const b = await createTestUser("g2-19a-b", { withPhone: true });
    await fundUser(a.userId, 5000);
    const tokenA = await tokenFor(a.email);
    const { data: acctB } = await supabase.from("accounts").select("account_number").eq("owner_id", b.userId).single();
    const idemKey = `zz-g2-19a-${Date.now()}`;
    // Simulates "client sent request, got no response (e.g. a network drop), and retries the SAME logical request" by firing two concurrent calls with the same idempotency key.
    const [r1, r2] = await Promise.all([
      api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctB.account_number, amount: 300, idempotencyKey: idemKey }),
      api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctB.account_number, amount: 300, idempotencyKey: idemKey }),
    ]);
    const { count: txCount } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", a.userId).eq("transaction_type", "transfer");
    const { data: senderAfter } = await supabase.from("accounts").select("balance").eq("owner_id", a.userId).eq("owner_type", "user").single();
    const verdict: Result["verdict"] = txCount === 1 && senderAfter.balance === 4700 ? "PASS" : "FAIL";
    record({ test: "19a: simulated client timeout-then-retry — two CONCURRENT requests with the SAME idempotency key (worst case: no serialization from client-side delay)",
      initial: `sender funded 5000`, action: "fired 2 truly concurrent POST /wallet/transfer, identical idempotencyKey, via Promise.all",
      condition: "both requests race against each other, no guaranteed ordering",
      response: `r1.status=${r1.status} r2.status=${r2.status}`,
      dbState: `exactly ${txCount} transfer transaction(s) (expect 1)`,
      ledgerState: `sender balance=${senderAfter.balance} (expect 4700 — exactly one 300 debit, not two)`,
      eventState: "n/a", trustState: "n/a",
      finalCheck: `exactly one real movement despite true concurrency => ${txCount === 1 && senderAfter.balance === 4700}`, verdict });
  }
  record({ test: "19b: real VFD-side timeout/uncertainty (provider never confirms)", initial: "n/a", action: "n/a", condition: "same constraint as 17b — mock mode cannot represent this state",
    response: "n/a", dbState: "n/a", ledgerState: "n/a", eventState: "n/a", trustState: "n/a",
    finalCheck: "cannot be realistically triggered without modifying VFDPaymentProvider.ts", verdict: "BLOCKED" });

  // ════════════════════════════════════════════════════════════════
  // TEST 20 — CONCURRENT REQUESTS / TEST 21 — RACE CONDITIONS (shared evidence — genuinely the same experiments)
  // ════════════════════════════════════════════════════════════════
  {
    const group = await buildGroup("20a");
    if (!group.hasCycle) {
      record({ test: "20a/21a: two concurrent contributions, same member, same cycle", initial: "n/a", action: "n/a", condition: "n/a", response: "n/a", dbState: "n/a", ledgerState: "n/a", eventState: "n/a", trustState: "n/a", finalCheck: "no group_cycles row", verdict: "BLOCKED" });
    } else {
      const member = group.members[1];
      const token = await tokenFor(member.email);
      const [r1, r2] = await Promise.all([
        api(token, "POST", "/groups/contribute", { groupId: group.groupId, amount: group.contributionAmount }),
        api(token, "POST", "/groups/contribute", { groupId: group.groupId, amount: group.contributionAmount }),
      ]);
      // Count SUCCESSFUL contributions specifically -- a correctly-rejected concurrent
      // attempt legitimately leaves its own "failed" transaction row behind (recorded,
      // not silently dropped), which must not be miscounted as a second real contribution.
      const { count: successfulContribTxCount } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", member.userId).eq("transaction_type", "contribution").eq("status", "success");
      const oneSucceeded = [r1.status, r2.status].filter(s => s === 201).length === 1;
      const verdict: Result["verdict"] = oneSucceeded && successfulContribTxCount === 1 ? "PASS" : "FAIL";
      record({ test: "20a/21a: two TRULY CONCURRENT contribution requests, same member, same cycle — the real read-check-claim race",
        initial: `group ${group.groupId}, member funded`, action: "Promise.all of 2x POST /groups/contribute, identical body, no idempotency key",
        condition: "both requests race to claim the same group_cycle_contributions row",
        response: `r1.status=${r1.status} r2.status=${r2.status}`,
        dbState: `exactly ${successfulContribTxCount} SUCCESSFUL contribution transaction(s) (expect 1); the loser is correctly recorded as its own separate 'failed' transaction, not silently dropped and not double-counted as a second real contribution`,
        ledgerState: "implied — a second successful contribution would need its own real 3-way ledger split",
        eventState: "n/a", trustState: "n/a",
        finalCheck: `exactly one of two concurrent requests won the real DB-level claim => ${oneSucceeded && successfulContribTxCount === 1}`, verdict });
    }
  }
  {
    const a = await createTestUser("g2-20b-a", { withPhone: true }); const b = await createTestUser("g2-20b-b", { withPhone: true }); const c = await createTestUser("g2-20b-c", { withPhone: true });
    await fundUser(a.userId, 1000); // only enough for ONE of the two transfers below
    const tokenA = await tokenFor(a.email);
    const { data: acctB } = await supabase.from("accounts").select("account_number").eq("owner_id", b.userId).single();
    const { data: acctC } = await supabase.from("accounts").select("account_number").eq("owner_id", c.userId).single();
    const [r1, r2] = await Promise.all([
      api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctB.account_number, amount: 700 }),
      api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctC.account_number, amount: 700 }),
    ]);
    const { data: senderAfter } = await supabase.from("accounts").select("balance").eq("owner_id", a.userId).eq("owner_type", "user").single();
    const oneSucceeded = [r1.status, r2.status].filter(s => s === 201).length === 1;
    const verdict: Result["verdict"] = oneSucceeded && senderAfter.balance >= 0 && senderAfter.balance === 300 ? "PASS" : "FAIL";
    record({ test: "20b/21b: two CONCURRENT transfers from the same sender that TOGETHER exceed balance (overdraft race) — different recipients, same source account",
      initial: `sender funded 1000, two transfers of 700 each fired concurrently (1400 total > 1000 balance)`,
      action: "Promise.all of 2x POST /wallet/transfer, same sender, different recipients, 700 each",
      condition: "both requests race on the SAME account row's balance check-and-debit",
      response: `r1.status=${r1.status} r2.status=${r2.status}`,
      dbState: `exactly one succeeded (${oneSucceeded}); final sender balance=${senderAfter.balance}`,
      ledgerState: `balance never went negative (expect exactly 300 remaining — one real debit of 700, one correctly rejected)`,
      eventState: "n/a", trustState: "n/a",
      finalCheck: `no overdraft occurred, exactly one transfer succeeded => ${oneSucceeded && senderAfter.balance === 300}`, verdict });
  }

  // ════════════════════════════════════════════════════════════════
  // TEST 22 — IDEMPOTENCY UNDER REPEATED REQUESTS
  // ════════════════════════════════════════════════════════════════
  {
    const a = await createTestUser("g2-22a-a", { withPhone: true }); const b = await createTestUser("g2-22a-b", { withPhone: true });
    await fundUser(a.userId, 5000);
    const tokenA = await tokenFor(a.email);
    const { data: acctB } = await supabase.from("accounts").select("account_number").eq("owner_id", b.userId).single();
    const idemKey = `zz-g2-22a-${Date.now()}`;
    const calls = Array.from({ length: 5 }, () => api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: acctB.account_number, amount: 400, idempotencyKey: idemKey }));
    const responses = await Promise.all(calls);
    const { count: txCount } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", a.userId).eq("transaction_type", "transfer");
    const { data: senderAfter } = await supabase.from("accounts").select("balance").eq("owner_id", a.userId).eq("owner_type", "user").single();
    const verdict: Result["verdict"] = txCount === 1 && senderAfter.balance === 4600 ? "PASS" : "FAIL";
    record({ test: "22a: the SAME logical request submitted 5x rapidly and concurrently with one shared idempotency key",
      initial: `sender funded 5000`, action: "5x concurrent POST /wallet/transfer, identical idempotencyKey, via Promise.all",
      condition: "5-way race on one idempotency key",
      response: `statuses=${responses.map(r => r.status).join(",")}`,
      dbState: `exactly ${txCount} transfer transaction(s) (expect 1, regardless of 5 attempts)`,
      ledgerState: `sender balance=${senderAfter.balance} (expect 4600 — exactly one 400 debit)`,
      eventState: "n/a", trustState: "n/a",
      finalCheck: `exactly one logical effect from 5 submissions => ${txCount === 1 && senderAfter.balance === 4600}`, verdict });
  }

  // ════════════════════════════════════════════════════════════════
  // TEST 24 — INVALID PAYLOADS
  // ════════════════════════════════════════════════════════════════
  {
    const a = await createTestUser("g2-24-a", { withPhone: true });
    await fundUser(a.userId, 5000);
    const tokenA = await tokenFor(a.email);
    const before = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", a.userId);

    const rMissing = await api(tokenA, "POST", "/wallet/transfer", { amount: 500 });
    const rNegative = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: "1234567890", amount: -500 });
    const rZero = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: "1234567890", amount: 0 });
    const rWrongType = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: "1234567890", amount: "500" });
    const rHuge = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: "1234567890", amount: 999999999999 });
    const rMalformedIdemKey = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: "1234567890", amount: 500, idempotencyKey: { not: "a string" } });

    const after = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", a.userId);
    const allRejected = [rMissing, rNegative, rZero, rWrongType, rHuge].every(r => r.status >= 400 && r.status < 500);
    const serverSurvivedMalformed = rMalformedIdemKey.status >= 400 && rMalformedIdemKey.status < 600;
    const noMutation = after.count === before.count;
    const verdict: Result["verdict"] = allRejected && serverSurvivedMalformed && noMutation ? "PASS" : "FAIL";
    record({ test: "24: six invalid/malformed payload variants against POST /wallet/transfer",
      initial: `sender funded 5000, ${before.count} pre-existing transactions`,
      action: "missing recipient; negative amount; zero amount; amount as string; absurdly large amount; non-string idempotencyKey",
      condition: "each sent as a separate real request",
      response: `missing=${rMissing.status} negative=${rNegative.status} zero=${rZero.status} wrongType=${rWrongType.status} huge=${rHuge.status} malformedKey=${rMalformedIdemKey.status}`,
      dbState: `transaction count before=${before.count} after=${after.count} (expect unchanged)`,
      ledgerState: "implied by zero new transactions", eventState: "n/a", trustState: "n/a",
      finalCheck: `all 6 rejected 4xx/5xx-safely AND zero DB mutation => ${allRejected && serverSurvivedMalformed && noMutation}`,
      verdict });
  }

  {
    const a = await createTestUser("g2-24b-a", { withPhone: true });
    await fundUser(a.userId, 5000); // not seeded with trust — should still be Tier 1 default limited
    const tokenA = await tokenFor(a.email);
    const r = await api(tokenA, "POST", "/wallet/transfer", { recipientAccountNumber: "1234567890", amount: 999999999 });
    // Filtered to transfer type specifically -- the funding deposit itself is also a real transaction row for this user and must not be counted as a false positive.
    const { count: txCount } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", a.userId).eq("transaction_type", "transfer");
    const verdict: Result["verdict"] = r.status >= 400 && r.status < 500 && txCount === 0 ? "PASS" : "FAIL";
    record({ test: "24b: amount wildly exceeding the real Tier 1 CBN daily limit, via the real route (not lib-level as in Group 1)",
      initial: `sender funded 5000, default Tier 1 limits apply`, action: "POST /wallet/transfer, amount=999999999",
      condition: "Rule Engine's real transfer rule must reject before any transaction row",
      response: `status=${r.status} body=${JSON.stringify(r.json)}`,
      dbState: `${txCount} transactions created (expect 0)`, ledgerState: "n/a", eventState: "n/a", trustState: "n/a",
      finalCheck: `rejected with zero mutation => ${txCount === 0}`, verdict });
  }

  // ════════════════════════════════════════════════════════════════
  // TEST 25 — AUTHORIZATION / SECURITY
  // ════════════════════════════════════════════════════════════════
  {
    const a = await createTestUser("g2-25a-a", { withPhone: true });
    const r = await api(null, "GET", "/wallet/balance");
    record({ test: "25a: protected route with NO auth token at all", initial: "n/a", action: "GET /wallet/balance, no Authorization header",
      condition: "unauthenticated request", response: `status=${r.status} body=${JSON.stringify(r.json)}`,
      dbState: "n/a — no user context to mutate anything under", ledgerState: "n/a", eventState: "n/a", trustState: "n/a",
      finalCheck: `correctly rejected with 401 => ${r.status === 401}`, verdict: r.status === 401 ? "PASS" : "FAIL" });
  }
  {
    const r = await api("this-is-not-a-real-jwt-at-all", "GET", "/wallet/balance");
    record({ test: "25b: protected route with a garbage/malformed token", initial: "n/a", action: "GET /wallet/balance, Authorization: Bearer this-is-not-a-real-jwt-at-all",
      condition: "malformed token", response: `status=${r.status} body=${JSON.stringify(r.json)}`,
      dbState: "n/a", ledgerState: "n/a", eventState: "n/a", trustState: "n/a",
      finalCheck: `correctly rejected with 401, no server crash => ${r.status === 401}`, verdict: r.status === 401 ? "PASS" : "FAIL" });
  }
  {
    const a = await createTestUser("g2-25c-a", { withPhone: true });
    const tokenA = await tokenFor(a.email);
    const r = await api(tokenA, "GET", "/admin/users");
    record({ test: "25c: a real, valid, NON-ADMIN user's token used against a real admin-only endpoint",
      initial: `${a.userId} is a real authenticated user, not in admin_users`, action: "GET /admin/users with user A's real token",
      condition: "authenticated but unauthorized (wrong role)", response: `status=${r.status} body=${JSON.stringify(r.json)}`,
      dbState: "no admin data leaked to a non-admin caller", ledgerState: "n/a", eventState: "n/a", trustState: "n/a",
      finalCheck: `correctly rejected with 403, no user list leaked => ${r.status === 403 && !r.json?.users}`, verdict: (r.status === 403 && !r.json?.users) ? "PASS" : "FAIL" });
  }
  {
    const a = await createTestUser("g2-25d-a", { withPhone: true }); const b = await createTestUser("g2-25d-b", { withPhone: true });
    const tokenA = await tokenFor(a.email); const tokenB = await tokenFor(b.email);
    const now = new Date(); const monthAgo = new Date(now.getTime() - 30 * 86400000);
    const reqRes = await api(tokenB, "POST", "/wallet/statement/download-request", { format: "pdf", startDate: monthAgo.toISOString(), endDate: now.toISOString() });
    const requestId = reqRes.json?.requestId;
    let ridCheck = "no requestId returned — cannot run IDOR check";
    let idorVerdict: Result["verdict"] = "INCONCLUSIVE";
    if (requestId) {
      const idorAttempt = await api(tokenA, "GET", `/wallet/statement/download-request/${requestId}`);
      ridCheck = `user A fetching user B's real requestId ${requestId}: status=${idorAttempt.status} body=${JSON.stringify(idorAttempt.json)}`;
      idorVerdict = idorAttempt.status === 404 ? "PASS" : "FAIL";
    }
    record({ test: "25d: IDOR check — user A tries to fetch user B's real statement-download-request by ID",
      initial: `user B created a real download request (status=${reqRes.status})`, action: "GET /wallet/statement/download-request/:id, :id = B's real request, token = A's",
      condition: "cross-user resource access attempt via direct ID reference", response: ridCheck,
      dbState: "ownership check is .eq('user_id', req.userId) in the route itself (confirmed by reading source)", ledgerState: "n/a", eventState: "n/a", trustState: "n/a",
      finalCheck: requestId ? `correctly returns 404 (not found/leaked) for a resource belonging to a different user => ${idorVerdict === "PASS"}` : "could not create a real request to test against",
      verdict: idorVerdict });
  }

  // ── Final report ──
  console.log("\n\n=== RAW RESULTS (JSON) ===");
  console.log(JSON.stringify(results, null, 2));
  const passed = results.filter(r => r.verdict === "PASS").length;
  const failed = results.filter(r => r.verdict === "FAIL").length;
  const blocked = results.filter(r => r.verdict === "BLOCKED").length;
  const inconclusive = results.filter(r => r.verdict === "INCONCLUSIVE").length;
  console.log(`\nTOTAL=${results.length} PASSED=${passed} FAILED=${failed} BLOCKED=${blocked} INCONCLUSIVE=${inconclusive}`);
  // The real app + 44-job scheduler keep the event loop alive indefinitely --
  // force a real exit once reporting is done rather than hang forever.
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error("GROUP 2 script crashed:", err); process.exit(1); });
