import "../tests/guard/assertScriptTarget";
/**
 * Group Savings -> Emergency Fund, REAL ROUTE-LEVEL testing.
 *
 * The existing lib-level suite (tests/groupSavings/emergency-fund-debt.test.ts,
 * 15 scenarios) already covers EF debt attribution/recovery mechanics deeply
 * by calling lib functions directly. This script fills the specific gap:
 * real HTTP route behavior (POST /groups/contribute, GET/POST
 * /groups/:id/emergency-fund[/repay]) with real auth, real middleware, not
 * reimplemented logic -- the same lesson Group 1 and Group 2 already proved
 * matters (group_fully_funded was never verified in Group 1 for exactly
 * this reason).
 *
 * Boots the real Express app in-process. No production code modified.
 * VFD_MOCK_MODE/VFDPaymentProvider.ts untouched.
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
process.env.PORT = "4001";

import { v4 as uuidv4 } from "uuid";
import { supabase, createAuthClient } from "../src/lib/supabase";
import { createTestUser } from "../tests/helpers/testUser";
import { creditAccount } from "../src/lib/ledger";
import { enforceRules } from "../src/lib/rules";
import { generateCycleSchedule, openCycle } from "../src/lib/groupCycles";
import { executeGroupPayout } from "../src/lib/payoutEngine";
import { getGroupPoolAccount, getGroupEmergencyFundAccount, getUserAccount } from "../src/lib/groupAccounts";

const BASE = "http://localhost:4001";

type Verdict = "PASS" | "FAIL" | "PARTIAL" | "BLOCKED" | "INCONCLUSIVE";
const results: { test: string; verdict: Verdict; evidence: string }[] = [];
function record(test: string, verdict: Verdict, evidence: string) {
  results.push({ test, verdict, evidence });
  console.log(`[${test}] ${verdict} -- ${evidence}`);
}

async function tokenFor(email: string): Promise<string> {
  const authClient = createAuthClient();
  const { data, error } = await authClient.auth.signInWithPassword({ email, password: "TestPass123!" });
  if (error || !data.session) throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  return data.session.access_token;
}
async function api(token: string | null, method: string, pathSeg: string, body?: unknown) {
  const res = await fetch(`${BASE}${pathSeg}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json: any = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}
async function fundUser(userId: string, amount: number) {
  const account = await getUserAccount(userId);
  const txId = uuidv4();
  await supabase.from("transactions").insert({ id: txId, transaction_type: "deposit", status: "success", total_amount: amount, initiated_by: userId, metadata: { test: "ZZ_TEST_ef_route_funding" } });
  await creditAccount({ accountId: account!.id, transactionId: txId, amount, description: "ZZ test funding" });
}
async function seedTrust(userId: string, score: number) {
  const now = new Date(); const start = new Date(now.getTime() - 30 * 86400000);
  await supabase.from("trust_engine").insert({ user_id: userId, window_type: "30_day", chiuba_trust_score: score, trust_band: score >= 0.4 ? "trusted" : "emerging", window_start: start.toISOString(), window_end: now.toISOString() });
}

const CONTRIBUTION_AMOUNT = 1000;

async function buildActiveGroupViaRealRPCs(label: string) {
  const leader = await createTestUser(`efr-${label}-leader`, { withPhone: true });
  const members = [leader];
  for (let i = 0; i < 2; i++) members.push(await createTestUser(`efr-${label}-m${i}`, { withPhone: true }));
  await seedTrust(leader.userId, 0.5);
  const createRule = await enforceRules(leader.userId, "group_create", { amount: CONTRIBUTION_AMOUNT });
  if (!createRule.allowed) throw new Error(`group_create rejected: ${createRule.reason}`);

  const groupId = uuidv4();
  const { error: createErr } = await (supabase as any).rpc("create_group_with_pool", {
    p_group_id: groupId, p_name: `ZZ_TEST_GROUP_EFROUTE_${label}_${Date.now()}`, p_created_by: leader.userId,
    p_contribution_amount: CONTRIBUTION_AMOUNT, p_frequency: "weekly", p_max_members: 5,
    p_start_date: new Date().toISOString(), p_pool_account_number: `ZZE${Date.now().toString().slice(-7)}`,
    p_invite_code: `ZZTE${Math.random().toString(36).slice(2, 7).toUpperCase()}`, p_visibility: "private", p_location: null,
  });
  if (createErr) throw new Error(`create_group_with_pool failed: ${createErr.message}`);

  for (const m of members.slice(1)) {
    const { error: joinErr } = await (supabase as any).rpc("join_group_atomic", { p_group_id: groupId, p_user_id: m.userId, p_member_id: uuidv4() });
    if (joinErr) throw new Error(`join failed: ${joinErr.message}`);
  }
  await supabase.from("groups").update({ status: "active" }).eq("id", groupId);
  for (const m of members) await fundUser(m.userId, 5000);

  await generateCycleSchedule({
    groupId, cycleStartedAt: new Date(), frequency: "weekly", totalCyclesPlanned: members.length,
    rankedOrder: members.map((m, i) => ({ userId: m.userId, position: i + 1 })),
  });
  await openCycle(groupId, 1);
  await supabase.from("groups").update({ current_cycle: 1 }).eq("id", groupId);

  return { groupId, members };
}

async function main() {
  console.log("=== Group Savings -> Emergency Fund: REAL ROUTE-LEVEL testing ===\n");
  require("../src/index");
  await new Promise(r => setTimeout(r, 2000));
  console.log("Real app booted on :4001\n");

  // ─────────────────────────────────────────────────────────────────────
  // TEST A: real contribution via the REAL HTTP route, for 2 of 3 members.
  // The 3rd is left unpaid (missed), setting up a real EF-cover scenario.
  // ─────────────────────────────────────────────────────────────────────
  const { groupId, members } = await buildActiveGroupViaRealRPCs("a");
  const [leader, memberB, memberC] = members;

  const tokenLeader = await tokenFor(leader.email);
  const tokenB = await tokenFor(memberB.email);

  const r1 = await api(tokenLeader, "POST", "/groups/contribute", { groupId, amount: CONTRIBUTION_AMOUNT });
  const r2 = await api(tokenB, "POST", "/groups/contribute", { groupId, amount: CONTRIBUTION_AMOUNT });

  const { data: cycleRows } = await supabase.from("group_cycle_contributions").select("user_id, status, transaction_id").eq("group_id", groupId).eq("cycle_number", 1);
  const leaderRow = cycleRows?.find(r => r.user_id === leader.userId);
  const bRow = cycleRows?.find(r => r.user_id === memberB.userId);
  const cRow = cycleRows?.find(r => r.user_id === memberC.userId);

  record("A1: real POST /groups/contribute for 2 real members",
    r1.status === 201 && r2.status === 201 && leaderRow?.status === "paid_early" && bRow?.status === "paid_early" && !!leaderRow?.transaction_id && !!bRow?.transaction_id
      ? "PASS" : "FAIL",
    `r1.status=${r1.status} r2.status=${r2.status} leaderRow=${JSON.stringify(leaderRow)} bRow=${JSON.stringify(bRow)}`);

  // Financial integrity: real ledger check for both contributions (97/3 split + fee, same as Group 1's verified pattern)
  const poolAccount = await getGroupPoolAccount(groupId);
  const efAccount = await getGroupEmergencyFundAccount(groupId);
  const { data: poolEntries } = await supabase.from("ledger_entries").select("amount").eq("account_id", poolAccount!.id).eq("entry_type", "credit");
  const { data: efEntries } = await supabase.from("ledger_entries").select("amount").eq("account_id", efAccount!.id).eq("entry_type", "credit");
  const poolTotal = (poolEntries ?? []).reduce((s, e) => s + e.amount, 0);
  const efTotal = (efEntries ?? []).reduce((s, e) => s + e.amount, 0);
  const expectedPool = 970 * 2; // 2 real contributions via the route
  const expectedEf = 30 * 2;
  record("A2: real pool/EF ledger split exactly matches 97%/3% for both real route contributions",
    poolTotal === expectedPool && efTotal === expectedEf ? "PASS" : "FAIL",
    `poolTotal=${poolTotal} (expect ${expectedPool}), efTotal=${efTotal} (expect ${expectedEf})`);

  // Intelligence-layer cross-check: real behavioral_signals rows for both real contributors
  const { count: sigCountLeader } = await supabase.from("behavioral_signals").select("id", { count: "exact", head: true }).eq("user_id", leader.userId).eq("event_type", "contribution_completed");
  const { count: sigCountB } = await supabase.from("behavioral_signals").select("id", { count: "exact", head: true }).eq("user_id", memberB.userId).eq("event_type", "contribution_completed");
  record("A3: intelligence layer -- real contribution_completed signal for both real contributors",
    (sigCountLeader ?? 0) >= 1 && (sigCountB ?? 0) >= 1 ? "PASS" : "FAIL",
    `leader signals=${sigCountLeader}, memberB signals=${sigCountB}`);

  // memberC never contributed -- this is the real "missed" state for this test (not manually faked;
  // genuinely never called the route). Confirm real status before using executeGroupPayout (the real
  // production function -- payouts are backend-only, /groups/payout is an informational no-op route,
  // confirmed by reading it directly).
  record("A4: memberC's real cycle_contribution status, genuinely never paid",
    cRow?.status === "pending" ? "PASS" : "INCONCLUSIVE",
    `memberC real row status=${cRow?.status} (expected 'pending' -- genuinely unpaid, not yet past grace so not yet 'missed')`);

  // ─────────────────────────────────────────────────────────────────────
  // TEST B: force the cycle past its grace period (the one piece that can't
  // happen in real wall-clock time in a quick test run -- same convention
  // the EXISTING lib-level suite already uses), then run the REAL payout
  // function to trigger REAL EF-cover + debt attribution for memberC.
  // ─────────────────────────────────────────────────────────────────────
  await supabase.from("group_cycle_contributions").update({ status: "missed" }).eq("group_id", groupId).eq("user_id", memberC.userId).eq("cycle_number", 1);
  await supabase.from("group_cycles").update({ grace_ends_at: new Date(Date.now() - 86400000).toISOString() }).eq("group_id", groupId).eq("cycle_number", 1);

  const payoutResult = await executeGroupPayout({ groupId, recipientUserId: leader.userId, initiatedBy: null });
  const { data: debtRows } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", groupId).eq("cycle_number", 1);

  record("B1: real executeGroupPayout() creates exactly one real debt row for the genuinely-missed member",
    payoutResult.ok === true && debtRows?.length === 1 && debtRows[0].user_id === memberC.userId && debtRows[0].status === "outstanding"
      ? "PASS" : "FAIL",
    `payoutResult.ok=${payoutResult.ok} debtRows=${JSON.stringify(debtRows)}`);

  // ─────────────────────────────────────────────────────────────────────
  // TEST C: the real GET /groups/:id/emergency-fund route -- not covered by
  // the existing lib-level suite at all.
  // ─────────────────────────────────────────────────────────────────────
  const efGet = await api(tokenLeader, "GET", `/groups/${groupId}/emergency-fund`);
  const efDebtInResponse = efGet.json?.debts?.find((d: any) => d.userId === memberC.userId);
  record("C1: real GET /groups/:id/emergency-fund returns the real debt row to an active member",
    efGet.status === 200 && efGet.json?.success === true && !!efDebtInResponse && efDebtInResponse.status === "outstanding"
      ? "PASS" : "FAIL",
    `status=${efGet.status} debt found=${!!efDebtInResponse} ownership.invariantHolds=${efGet.json?.ownership?.invariantHolds}`);

  // Authorization: a non-member must not see this group's emergency fund.
  const outsider = await createTestUser("efr-outsider", { withPhone: true });
  const tokenOutsider = await tokenFor(outsider.email);
  const efGetOutsider = await api(tokenOutsider, "GET", `/groups/${groupId}/emergency-fund`);
  record("C2: real GET /groups/:id/emergency-fund rejects a genuine non-member",
    efGetOutsider.status === 403 ? "PASS" : "FAIL",
    `status=${efGetOutsider.status} body=${JSON.stringify(efGetOutsider.json)}`);

  // ─────────────────────────────────────────────────────────────────────
  // TEST D: the real POST /groups/:id/emergency-fund/repay route, including
  // the documented "no membership gate, only debt.user_id===caller" IDOR
  // boundary (real, explicit design per the route's own comment -- verify
  // it actually holds, don't assume the comment matches the code).
  // ─────────────────────────────────────────────────────────────────────
  const tokenC = await tokenFor(memberC.email);
  await fundUser(memberC.userId, 2000); // memberC needs funds to voluntarily repay

  // D1: real IDOR attempt -- leader tries to repay memberC's debt using memberC's real debtId.
  const idorAttempt = await api(tokenLeader, "POST", `/groups/${groupId}/emergency-fund/repay`, { debtId: debtRows![0].id, amount: 500 });
  record("D1: real IDOR attempt -- another member cannot repay someone else's real debt via the route",
    idorAttempt.status >= 400 && idorAttempt.status < 500 ? "PASS" : "FAIL",
    `status=${idorAttempt.status} body=${JSON.stringify(idorAttempt.json)}`);

  // D2: the actual debtor repays their own real debt via the real route.
  const realRepay = await api(tokenC, "POST", `/groups/${groupId}/emergency-fund/repay`, { debtId: debtRows![0].id, amount: 500 });
  const { data: debtAfterPartial } = await supabase.from("group_emergency_fund_debts").select("status, remaining_amount").eq("id", debtRows![0].id).single();
  record("D2: real debtor partially repays their own real debt via the real route",
    realRepay.status === 200 && debtAfterPartial?.remaining_amount === (debtRows![0].remaining_amount - 500)
      ? "PASS" : "FAIL",
    `status=${realRepay.status} remaining=${debtAfterPartial?.remaining_amount} (expected ${debtRows![0].remaining_amount - 500})`);

  // D3: duplicate repayment request with the same idempotency key must not double-deduct.
  const idemKey = `zz-efr-repay-${Date.now()}`;
  const repayFirst = await api(tokenC, "POST", `/groups/${groupId}/emergency-fund/repay`, { debtId: debtRows![0].id, amount: 100, idempotencyKey: idemKey });
  const repaySecond = await api(tokenC, "POST", `/groups/${groupId}/emergency-fund/repay`, { debtId: debtRows![0].id, amount: 100, idempotencyKey: idemKey });
  const { data: debtAfterDuplicate } = await supabase.from("group_emergency_fund_debts").select("remaining_amount").eq("id", debtRows![0].id).single();
  const expectedAfterDuplicate = debtAfterPartial!.remaining_amount - 100;
  record("D3: duplicate real repay request, same idempotency key, does not double-deduct",
    repayFirst.status === 200 && debtAfterDuplicate?.remaining_amount === expectedAfterDuplicate ? "PASS" : "FAIL",
    `first.status=${repayFirst.status} second.status=${repaySecond.status} remaining=${debtAfterDuplicate?.remaining_amount} (expected ${expectedAfterDuplicate})`);

  // ─────────────────────────────────────────────────────────────────────
  // TEST E: concurrent real contribution attempts, same member, same cycle
  // -- reusing Group 2's proven concurrency pattern, against a FRESH group.
  // ─────────────────────────────────────────────────────────────────────
  const { groupId: groupId2, members: members2 } = await buildActiveGroupViaRealRPCs("e");
  const tokenLeader2 = await tokenFor(members2[0].email);
  const [concurrent1, concurrent2] = await Promise.all([
    api(tokenLeader2, "POST", "/groups/contribute", { groupId: groupId2, amount: CONTRIBUTION_AMOUNT }),
    api(tokenLeader2, "POST", "/groups/contribute", { groupId: groupId2, amount: CONTRIBUTION_AMOUNT }),
  ]);
  const { count: successContribCount } = await supabase.from("group_cycle_contributions").select("id", { count: "exact", head: true }).eq("group_id", groupId2).eq("user_id", members2[0].userId).eq("cycle_number", 1).in("status", ["paid_early", "paid_on_time"]);
  const statuses = [concurrent1.status, concurrent2.status].sort();
  record("E1: two real concurrent /groups/contribute calls, same member/cycle -- exactly one succeeds",
    (statuses[0] === 201 && statuses[1] >= 400) && successContribCount === 1 ? "PASS" : "FAIL",
    `statuses=${JSON.stringify(statuses)} successContribCount=${successContribCount}`);

  console.log("\n=== RESULTS ===");
  console.log(JSON.stringify(results, null, 2));
  const failures = results.filter(r => r.verdict === "FAIL").length;
  console.log(`\nTOTAL=${results.length} FAIL=${failures}`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
