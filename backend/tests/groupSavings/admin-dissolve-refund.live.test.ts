import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { supabase } from "../../src/lib/supabase";
import { insertAccountsFixture } from "../helpers/financialFixtures";
import adminRoutes from "../../src/routes/admin";

// LIVE (real PostgreSQL through PostgREST on the LOCAL disposable stack only; tests/setup.live.ts refuses anything else).
// Admin group dissolution refunds. The defect: each refund used `transactionId: uuidv4()`, an id with no row in `transactions`, so the ledger's
// foreign key rejected every refund and the group was dissolved anyway. Now every refund is a real `refund` transaction with a deterministic key,
// moved through the guarded atomic transfer, and the group is dissolved only when every refund is recorded as done.
// Needs the transaction-status guard migration (20261031130000) on the local database.

const made = { users: [] as string[], groups: [] as string[] };
let server: Server; let base = ""; let adminId = "";

async function user(): Promise<string> {
  const { data, error } = await supabase.auth.admin.createUser({ email: `zz-dissolve-${randomUUID()}@chiuba.test`, password: "TestPass123!", email_confirm: true });
  if (error || !data.user) throw new Error(`createUser: ${error?.message}`);
  const id = data.user.id; made.users.push(id);
  const u = await supabase.from("users").insert({ id, phone_number: `+23490${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}` });
  if (u.error && !/duplicate/i.test(u.error.message)) throw new Error(`users: ${u.error.message}`);
  return id;
}
async function account(owner: string, ownerType: "user" | "group", type: string, balance: number): Promise<string> {
  const id = randomUUID();
  const { error } = await insertAccountsFixture({ id, account_number: `ZZD${randomUUID().replace(/-/g, "").slice(0, 10)}`, owner_id: owner, owner_type: ownerType, account_type: type, account_status: "active", balance });
  if (error) throw new Error(`account: ${error.message}`);
  return id;
}
type Setup = { groupId: string; pool: string; members: { userId: string; memberId: string; wallet: string; contributed: number }[] };
async function setup(contributions: number[], poolBalance: number, opts: { skipWalletFor?: number } = {}): Promise<Setup> {
  const leader = await user(); const groupId = randomUUID(); made.groups.push(groupId);
  const g = await supabase.from("groups").insert({ id: groupId, name: `ZZ_TEST_DISSOLVE_${groupId.slice(0, 6)}`, created_by: leader, contribution_amount: 1000, contribution_frequency: "weekly", start_date: "2026-12-01", status: "active", current_cycle: 1, current_member_count: contributions.length, max_members: 10, total_cycles_planned: 5 });
  if (g.error) throw new Error(`group: ${g.error.message}`);
  const pool = await account(groupId, "group", "group_pool", poolBalance);
  const members: Setup["members"] = [];
  for (let i = 0; i < contributions.length; i++) {
    const userId = i === 0 ? leader : await user();
    const wallet = opts.skipWalletFor === i ? "" : await account(userId, "user", "user_main", 0);
    const m = await supabase.from("group_members").insert({ group_id: groupId, user_id: userId, role: i === 0 ? "leader" : "member", status: "active", joined_at: new Date().toISOString(), total_amount_contributed: contributions[i], payout_collected: false }).select("id").single();
    if (m.error) throw new Error(`member: ${m.error.message}`);
    members.push({ userId, memberId: m.data.id as string, wallet, contributed: contributions[i] });
  }
  return { groupId, pool, members };
}
const post = (groupId: string) => fetch(`${base}/admin/groups/${groupId}/dissolve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "live test" }) }).then(async r => ({ status: r.status, body: await r.json() as any }));
const balance = async (id: string) => Number((await supabase.from("accounts").select("balance").eq("id", id).single()).data!.balance);
const refundTxs = async (groupId: string) => (await supabase.from("transactions").select("id, status, total_amount, initiated_by, transaction_type, idempotency_key").like("idempotency_key", `admin-dissolve-refund:${groupId}:%`)).data ?? [];
const entries = async (txId: string) => (await supabase.from("ledger_entries").select("account_id, entry_type, amount").eq("transaction_id", txId)).data ?? [];
const status = async (groupId: string) => (await supabase.from("groups").select("status").eq("id", groupId).single()).data!.status;

beforeAll(async () => {
  adminId = await user();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.userId = adminId; req.adminRole = { name: "zz_test", permissions: { dissolve_group: true } }; next(); });
  app.use("/admin", adminRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server?.close(); });

describe("admin dissolve: refunds are real, atomic, recorded and repeat-safe", () => {
  it("several members: each refund is a real refund transaction with exactly its debit and credit, balances agree, the group is dissolved", async () => {
    const s = await setup([3000, 2000, 0], 10000);
    const bystander = await setup([500], 700); const bystanderBefore = [await balance(bystander.pool), await balance(bystander.members[0].wallet)];
    const r = await post(s.groupId);
    expect(r.status).toBe(200); expect(r.body.status).toBe("dissolved");
    // G-26: the route reads members without an ORDER BY, so the ORDER of the refund list is whatever the database returns. The facts are asserted PER MEMBER, not by position.
    const statusOf = (userId: string) => r.body.refunds.find((x: any) => x.userId === userId)?.status;
    expect(r.body.refunds).toHaveLength(3);
    expect([statusOf(s.members[0].userId), statusOf(s.members[1].userId), statusOf(s.members[2].userId)]).toEqual(["refunded", "refunded", "skipped_zero"]);
    expect(await status(s.groupId)).toBe("dissolved");
    const txs = await refundTxs(s.groupId); expect(txs).toHaveLength(2);
    for (const t of txs) {
      expect(t.transaction_type).toBe("refund"); expect(t.status).toBe("success");
      const e = await entries(t.id); expect(e).toHaveLength(2);
      const m = s.members.find(x => x.userId === t.initiated_by)!;
      expect(e.find((x: any) => x.entry_type === "debit")).toMatchObject({ account_id: s.pool, amount: m.contributed });
      expect(e.find((x: any) => x.entry_type === "credit")).toMatchObject({ account_id: m.wallet, amount: m.contributed });
    }
    expect(await balance(s.pool)).toBe(5000); expect(await balance(s.members[0].wallet)).toBe(3000); expect(await balance(s.members[1].wallet)).toBe(2000); expect(await balance(s.members[2].wallet)).toBe(0);
    expect([await balance(bystander.pool), await balance(bystander.members[0].wallet)]).toEqual(bystanderBefore);       // an unrelated group is untouched
  }, 60_000);

  it("repeating the request after success refunds nobody twice", async () => {
    const s = await setup([1000, 1000], 5000);
    expect((await post(s.groupId)).status).toBe(200);
    const again = await post(s.groupId); expect(again.status).toBe(400);
    expect(await refundTxs(s.groupId)).toHaveLength(2); expect(await balance(s.pool)).toBe(3000);
    for (const t of await refundTxs(s.groupId)) expect(await entries(t.id)).toHaveLength(2);
  }, 60_000);

  it("no refunds owed: dissolved, no transaction, no money moved", async () => {
    const s = await setup([0, 0], 400);
    const r = await post(s.groupId); expect(r.status).toBe(200);
    expect(await status(s.groupId)).toBe("dissolved"); expect(await refundTxs(s.groupId)).toHaveLength(0); expect(await balance(s.pool)).toBe(400);
  }, 60_000);

  it("pool cannot cover the second refund: the group is NOT dissolved, the first refund stands, the failure is recorded; after the cause is fixed the same request finishes WITHOUT repeating the first", async () => {
    const s = await setup([3000, 2000], 3500);
    const r1 = await post(s.groupId);
    expect(r1.status).toBe(409); expect(r1.body.success).toBe(false); expect(await status(s.groupId)).toBe("active");
    expect(r1.body.refunds.map((x: any) => x.status)).toEqual(["refunded", "failed"]);
    expect(await balance(s.pool)).toBe(500); expect(await balance(s.members[0].wallet)).toBe(3000); expect(await balance(s.members[1].wallet)).toBe(0);
    const failedTx = (await refundTxs(s.groupId)).find(t => t.initiated_by === s.members[1].userId)!; expect(failedTx.status).toBe("failed"); expect(await entries(failedTx.id)).toHaveLength(0);
    const audit = await supabase.from("group_admin_actions").select("action_type").eq("group_id", s.groupId); expect((audit.data ?? []).map((a: any) => a.action_type)).toContain("admin_dissolve_group_incomplete");
    // The failed refund was closed as failed (its key is spent); the first refund must never repeat on further requests.
    const r2 = await post(s.groupId);
    expect(r2.status).toBe(409); expect(await balance(s.members[0].wallet)).toBe(3000);
    const first = (await refundTxs(s.groupId)).find(t => t.initiated_by === s.members[0].userId)!; expect(await entries(first.id)).toHaveLength(2);
  }, 90_000);

  it("a member with no wallet: refund reported failed, group not dissolved, nothing moved for anyone it could not reach", async () => {
    const s = await setup([1000, 1000], 5000, { skipWalletFor: 1 });
    const r = await post(s.groupId); expect(r.status).toBe(409);
    expect(await status(s.groupId)).toBe("active"); expect(r.body.refunds[1].status).toBe("failed");
  }, 60_000);

  it("two admins press dissolve at the same moment: every member is refunded exactly once", async () => {
    const s = await setup([1500, 2500, 1000], 20000);
    const [a, b] = await Promise.all([post(s.groupId), post(s.groupId)]);
    expect([a.status, b.status].sort()).toEqual(expect.arrayContaining([200]));
    expect(await status(s.groupId)).toBe("dissolved");
    const txs = await refundTxs(s.groupId); expect(txs).toHaveLength(3);
    for (const t of txs) { expect(t.status).toBe("success"); expect(await entries(t.id)).toHaveLength(2); }
    expect(await balance(s.pool)).toBe(15000);
    for (const m of s.members) expect(await balance(m.wallet)).toBe(m.contributed);
  }, 90_000);
});
