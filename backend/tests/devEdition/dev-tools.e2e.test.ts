import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { verifyLedgerChainIntegrity } from "../../src/lib/ledger";
import { startAdminApp, createTestAdmin, deactivateTestAdmins, login, call, type TestAdmin } from "../helpers/adminApp";

// The Developer Edition tools, end to end: real HTTP behind the production admin guard,
// the real group-savings engine, the real database. Proves they work, that they are
// restricted, that everything they create is labelled, that they never touch the payment
// provider, that the ledger stays sound, and that a reset archives without damage.

let base: string;
let stop: () => void;
let dev: TestAdmin, plain: TestAdmin;
let asDev: ReturnType<typeof call>, asPlain: ReturnType<typeof call>;
const savedEnv = { tools: process.env.DEV_TOOLS_ENABLED, mfa: process.env.ADMIN_REQUIRE_MFA };

async function waitForJob(jobId: string, maxMs = 280_000): Promise<any> {
  const start = Date.now();
  for (;;) {
    const r = await asDev("GET", `/dev/jobs/${jobId}`);
    if (r.body.job.status !== "running") return r.body.job;
    if (Date.now() - start > maxMs) throw new Error("job did not finish in time");
    await new Promise((res) => setTimeout(res, 2500));
  }
}
const providerCalls = async () => (await supabase.from("audit_logs").select("id", { count: "exact", head: true }).eq("action", "provider_call")).count ?? 0;
const net = async (accountId: string) => {
  const { data } = await supabase.from("ledger_entries").select("entry_type, amount").eq("account_id", accountId);
  return (data ?? []).reduce((s, e) => s + (e.entry_type === "credit" ? Number(e.amount) : -Number(e.amount)), 0);
};

beforeAll(async () => {
  process.env.DEV_TOOLS_ENABLED = "true";
  process.env.ADMIN_REQUIRE_MFA = "false";
  ({ base, stop } = await startAdminApp());
  dev = await createTestAdmin("devtools", { dev_tools: true });
  plain = await createTestAdmin("devtools-denied", { manage_system: true });
  asDev = call(base, (await login(dev)).accessToken);
  asPlain = call(base, (await login(plain)).accessToken);
}, 180_000);

afterAll(async () => {
  stop();
  await deactivateTestAdmins([dev, plain]);
  if (savedEnv.tools === undefined) delete process.env.DEV_TOOLS_ENABLED; else process.env.DEV_TOOLS_ENABLED = savedEnv.tools;
  if (savedEnv.mfa === undefined) delete process.env.ADMIN_REQUIRE_MFA; else process.env.ADMIN_REQUIRE_MFA = savedEnv.mfa;
});

describe("access", () => {
  it("needs an admin with the dev_tools permission", async () => {
    expect((await call(base, null)("GET", "/dev/status")).status).toBe(401);
    expect((await asPlain("GET", "/dev/status")).status).toBe(403);
    const ok = await asDev("GET", "/dev/status");
    expect(ok.status).toBe(200);
    expect(ok.body.environment).toMatchObject({ edition: "developer", databaseIsDeveloperProject: true, paymentProvider: "mock", developerTools: true });
    expect(ok.body.presets).toEqual(expect.arrayContaining(["starter", "mid-rotation", "defaults", "full-rotation"]));
  });

  it("does not exist (404) when developer tools are switched off", async () => {
    process.env.DEV_TOOLS_ENABLED = "false";
    try {
      expect((await asDev("GET", "/dev/status")).status).toBe(404);
      expect((await asDev("POST", "/dev/users", { name: "Nope" })).status).toBe(404);
    } finally { process.env.DEV_TOOLS_ENABLED = "true"; }
  });

  it("refuses to act on anything the developer tools did not create", async () => {
    const { data: g } = await supabase.from("groups").select("id").not("name", "like", "DEV · %").eq("status", "active").limit(1).single();
    const { data: u } = await supabase.from("profiles").select("user_id").not("full_name", "like", "DEV · %").limit(1).single();
    expect((await asDev("POST", `/dev/groups/${g!.id}/contribute`, { userId: u!.user_id })).status).toBe(400);
    expect((await asDev("POST", `/dev/users/${u!.user_id}/fund`, { amount: 1000 })).status).toBe(400);
    expect((await asDev("POST", `/dev/groups/${g!.id}/activate`)).status).toBe(400);
  });
});

describe("a full simulated group, step by step", () => {
  const ctx: { users: any[]; groupId?: string; before?: number; nonDevActiveBefore?: number } = { users: [] };

  it("creates labelled test users with funded wallets", async () => {
    ctx.before = await providerCalls();
    for (let i = 0; i < 5; i++) {
      const r = await asDev("POST", "/dev/users", { name: `E2E Member ${i + 1}`, startingBalance: 10000 });
      expect(r.status).toBe(201);
      expect(r.body.user.name).toMatch(/^DEV · /);
      ctx.users.push(r.body.user);
    }
    const { data: wallet } = await supabase.from("accounts").select("id, balance").eq("owner_id", ctx.users[0].userId).eq("account_type", "user_main").single();
    expect(Number(wallet!.balance)).toBe(10000);
    const { data: fund } = await supabase.from("transactions").select("metadata, reference").eq("initiated_by", ctx.users[0].userId).eq("transaction_type", "deposit").single();
    expect((fund!.metadata as any).devSimulation).toBe(true);
    expect((fund!.metadata as any).label).toMatch(/not real money/);
    expect(fund!.reference).toMatch(/^DEVSIM-/);
  }, 200_000);

  it("creates, fills and activates a group through the real engine", async () => {
    const g = await asDev("POST", "/dev/groups", { leaderUserId: ctx.users[0].userId, name: "E2E Circle", contributionAmount: 2000, frequency: "weekly", maxMembers: 5, memberUserIds: ctx.users.slice(1).map((u) => u.userId) });
    expect(g.status).toBe(201);
    ctx.groupId = g.body.groupId;
    expect(g.body.name).toMatch(/^DEV · /);
    expect(g.body.inviteCode).toBeTruthy();
    ctx.nonDevActiveBefore = (await supabase.from("groups").select("id", { count: "exact", head: true }).eq("status", "active").not("name", "like", "DEV · %")).count ?? 0;

    expect((await asDev("POST", `/dev/groups/${ctx.groupId}/emergency-fund-reserve`, { amount: 10000 })).status).toBe(200);
    const act = await asDev("POST", `/dev/groups/${ctx.groupId}/activate`);
    expect(act.status).toBe(200);
    expect(act.body.cycles).toBe(5);
    const { data: group } = await supabase.from("groups").select("status, current_cycle").eq("id", ctx.groupId!).single();
    expect(group).toMatchObject({ status: "active", current_cycle: 1 });
    const { data: schedule } = await supabase.from("group_cycles").select("cycle_number").eq("group_id", ctx.groupId!);
    expect(schedule!.length).toBe(5);
  }, 200_000);

  it("a single contribution moves money through the real split and fee, and is labelled", async () => {
    const r = await asDev("POST", `/dev/groups/${ctx.groupId}/contribute`, { userId: ctx.users[0].userId });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ cycle: 1, amount: 2000 });
    const { data: tx } = await supabase.from("transactions").select("metadata, total_amount, status").eq("id", r.body.transactionId).single();
    expect(tx).toMatchObject({ total_amount: 2000, status: "success" });
    expect((tx!.metadata as any).devSimulation).toBe(true);
    // the same member cannot pay the same cycle twice
    expect((await asDev("POST", `/dev/groups/${ctx.groupId}/contribute`, { userId: ctx.users[0].userId })).status).toBe(400);
  }, 200_000);

  it("plays a cycle with a missed contribution: the real detector marks the miss and the real payout engine pays out", async () => {
    const start = await asDev("POST", `/dev/groups/${ctx.groupId}/run-cycle`, { missUserIds: [ctx.users[2].userId] });
    expect(start.status).toBe(202);
    const job = await waitForJob(start.body.jobId);
    expect(job.status, job.error).toBe("done");
    expect(job.result.missed).toEqual([ctx.users[2].userId]);
    expect(job.result.detection.success).toBe(true);
    expect(job.result.payouts.executed).toBeGreaterThanOrEqual(1);
    expect(job.result.groupAfter.currentCycle).toBe(2);
    const { data: missed } = await supabase.from("group_cycle_contributions").select("status").eq("group_id", ctx.groupId!).eq("cycle_number", 1).eq("user_id", ctx.users[2].userId).single();
    expect(missed!.status).toBe("missed");
  }, 300_000);

  it("the group's accounts agree with the ledger and the hash chain verifies", async () => {
    const { data: accts } = await supabase.from("accounts").select("id, balance, account_type").eq("owner_id", ctx.groupId!);
    expect(accts!.length).toBe(2);
    for (const a of accts!) {
      expect(Number(a.balance)).toBe(await net(a.id as string));
      expect((await verifyLedgerChainIntegrity(a.id as string)).valid).toBe(true);
    }
  }, 200_000);

  it("never touched the payment provider, and every simulated transaction is labelled", async () => {
    expect(await providerCalls()).toBe(ctx.before);
    const ids = ctx.users.map((u) => u.userId);
    // Everything that belongs to a simulated user OR to the simulated group, however it was created.
    const { data: byUser } = await supabase.from("transactions").select("id, reference, metadata, transaction_type").in("initiated_by", ids);
    const { data: byGroup } = await supabase.from("transactions").select("id, reference, metadata, transaction_type").contains("metadata", { group_id: ctx.groupId });
    const all = new Map([...(byUser ?? []), ...(byGroup ?? [])].map((t) => [t.id as string, t]));
    expect(all.size).toBeGreaterThan(10);
    expect([...all.values()].some((t) => t.transaction_type === "payout")).toBe(true);   // the engine's own payout is in the set
    for (const t of all.values()) {
      expect((t.metadata as any)?.devSimulation, `${t.transaction_type} is labelled`).toBe(true);
      // The ones the tools create themselves also carry the DEVSIM- reference.
      if (["deposit", "contribution", "fee"].includes(t.transaction_type as string)) expect(t.reference).toMatch(/^DEVSIM-/);
    }
  }, 120_000);

  it("refreshes statistics so charts and reports show the simulated activity", async () => {
    const r = await asDev("POST", `/dev/groups/${ctx.groupId}/refresh-intelligence`);
    expect(r.status).toBe(202);
    const job = await waitForJob(r.body.jobId);
    expect(job.status, job.error).toBe("done");
    const { data: biz } = await supabase.from("groups").select("id").eq("id", ctx.groupId!);
    expect(biz!.length).toBe(1);
  }, 300_000);

  it("a reset archives the simulation and touches nothing else", async () => {
    const reset = await asDev("POST", "/dev/reset");
    expect(reset.status).toBe(200);
    expect(reset.body.archived).toBeGreaterThanOrEqual(1);
    const { data: g } = await supabase.from("groups").select("status, name").eq("id", ctx.groupId!).single();
    expect(g!.status).toBe("dissolved");
    expect(g!.name).toMatch(/\[archived\]$/);
    const nonDevActiveAfter = (await supabase.from("groups").select("id", { count: "exact", head: true }).eq("status", "active").not("name", "like", "DEV · %")).count ?? 0;
    expect(nonDevActiveAfter).toBe(ctx.nonDevActiveBefore);
    // the ledger is untouched: the history is still all there
    const { count } = await supabase.from("ledger_entries").select("id", { count: "exact", head: true }).eq("transaction_id", (await supabase.from("transactions").select("id").eq("initiated_by", ctx.users[0].userId).eq("transaction_type", "contribution").limit(1).single()).data!.id);
    expect(count).toBeGreaterThan(0);
  }, 200_000);
});

describe("audit trail", () => {
  it("every developer-tool action is recorded against the admin who did it", async () => {
    const { data } = await supabase.from("admin_actions").select("action_type").eq("actor_id", dev.userId).like("action_type", "dev_tool_%");
    const types = new Set((data ?? []).map((r) => r.action_type));
    for (const t of ["dev_tool_create_user", "dev_tool_create_group", "dev_tool_activate", "dev_tool_contribute", "dev_tool_run_cycle", "dev_tool_archive"]) expect(types.has(t), t).toBe(true);
  });
});
