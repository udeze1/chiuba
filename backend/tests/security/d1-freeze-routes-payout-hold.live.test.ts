import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// OW-92 STAGE 1 + 2 + 5 (Day 105): the D1 freeze/unfreeze ROUTES joined to the REAL set_account_status function, behind the SAME admin guard chain the production server installs (installAdminGuards: authMiddleware,
// the real requireAdmin that loads the active admin_users row and role from the database, the limiter), and then joined to the A4 payout hold: freeze by route, scheduled payout held, unfreeze by route, payout released.
// This is the "route to real database" join that Day 95 recorded as untested. REAL: routers, guards, permission checks, set_account_status, the account-status sync trigger, admin_actions, the OW-66 ledger guard,
// the payout engine, the hold table, a real PostgreSQL through the real PostgREST. SIMULATED: only the JWT check (a header names the user), MFA (off), events (captured), signals/rules. Disposable database only: refused anywhere else.
// NOT covered: a deployed server, real JWT/MFA (see the separate admin MFA suites), real notifications.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";
process.env.RATE_LIMIT_DEV_BYPASS = "true"; process.env.ADMIN_REQUIRE_MFA = "false";

const h = vi.hoisted(() => ({ events: [] as { eventType: string; aggregateId?: string; payload: any }[] }));
vi.mock("../../src/middleware/auth", async (orig) => ({
  ...(await orig<typeof import("../../src/middleware/auth")>()),
  authMiddleware: (req: { headers: Record<string, string>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    const u = req.headers["x-user"]; if (!u) { res.status(401).json({ error: "Authentication required" }); return; }
    req.userId = u; next();
  },
}));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { h.events.push(e); return { id: "evt" }; } }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/rules", async () => ({ ...(await vi.importActual<any>("../../src/lib/rules")), enforceRules: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));

import { installAdminGuards } from "../../src/middleware/adminGuard";
import adminRoutes from "../../src/routes/admin";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { setBalanceViaLedgerSql } from "../helpers/financialFixtures";
import { executeGroupPayout } from "../../src/lib/payoutEngine";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-X", "-q", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const first = (q: string) => sql(q).split("\n")[0];
const rnd = () => Math.random().toString(36).slice(2, 8);

let server: Server; let base = ""; let orgId = "";
const staffRows: string[] = [];
const send = async (method: string, url: string, user: string | undefined, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
};
async function staff(label: string, permissions: Record<string, boolean>) {
  const u = await createTestUser(`d1-${label}`);
  const { data: role, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_d1_${label}_${Date.now()}`, permissions }).select("id").single();
  if (re || !role) throw new Error(re?.message);
  const { data: row, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: u.userId, role_id: (role as any).id, is_active: true }).select("id").single();
  if (ae || !row) throw new Error(ae?.message);
  staffRows.push((row as any).id);
  return { userId: u.userId };
}
const status = (userId: string) => first(`select account_status from accounts where owner_id='${userId}' and owner_type='user' and account_type='user_main'`);
const profileStatus = (userId: string) => first(`select account_status from profiles where user_id='${userId}'`);
const actions = (userId: string) => Number(first(`select count(*) from admin_actions where target_entity_id='${userId}'`));
const walletOf = (userId: string) => first(`select id from accounts where owner_id='${userId}' and owner_type='user' and account_type='user_main'`);
const bal = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const fingerprint = () => sql("select (select count(*) from ledger_entries)||'|'||(select coalesce(sum(balance),0) from accounts)||'|'||(select count(*) from transactions)");

beforeAll(async () => {
  if (!LOCAL) return;
  orgId = first("select org_id from admin_roles limit 1"); process.env.CHIUBA_ORG_ID = orgId;
  const app = express(); app.use(express.json()); app.use(requestId); app.use(requestContextMiddleware);
  installAdminGuards(app); app.use("/admin", adminRoutes); app.use(globalErrorHandler as any);
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);
afterAll(async () => { server?.close(); for (const id of staffRows) await supabase.from("admin_users").update({ is_active: false }).eq("id", id); });

d("D1 routes against the real set_account_status (real guard chain)", () => {
  it("who can reach the freeze route: no credentials 401; a customer who is not staff 403; staff without freeze_user 403; the account is untouched in every case", async () => {
    const cust = await createTestUser("d1-cust"); const target = await createTestUser("d1-target1"); const noPerm = await staff("noperm", { manage_support: true });
    expect((await send("POST", `/admin/users/${target.userId}/freeze`, undefined, { reason: "no credentials here" })).status).toBe(401);
    expect((await send("POST", `/admin/users/${target.userId}/freeze`, cust.userId, { reason: "a customer is not staff" })).status).toBe(403);
    const r = await send("POST", `/admin/users/${target.userId}/freeze`, noPerm.userId, { reason: "staff without the permission" });
    expect(r.status).toBe(403); expect(r.body.error).toBe("Missing permission: freeze_user");
    expect(status(target.userId)).toBe("active"); expect(actions(target.userId)).toBe(0);
  });

  it("freeze then unfreeze: the route calls the real function once each; the account, profile (by trigger) and one admin_actions row per change agree; repeats and bad input are refused safely", async () => {
    const adm = await staff("freezer", { freeze_user: true }); const t = await createTestUser("d1-target2"); const before = fingerprint(); const ev0 = h.events.length;
    const bad = await send("POST", `/admin/users/${t.userId}/freeze`, adm.userId, {}); expect(bad.status).toBe(400); expect(status(t.userId)).toBe("active");
    expect((await send("POST", `/admin/users/${randomUUID()}/freeze`, adm.userId, { reason: "an unknown customer" })).status).toBe(404);
    const f = await send("POST", `/admin/users/${t.userId}/freeze`, adm.userId, { reason: "suspected account takeover, d1 test" });
    expect(f.status).toBe(200); expect(status(t.userId)).toBe("frozen"); expect(profileStatus(t.userId)).toBe("frozen"); expect(actions(t.userId)).toBe(1);
    expect(first(`select actor_id::text from admin_actions where target_entity_id='${t.userId}'`)).toBe(adm.userId);
    const again = await send("POST", `/admin/users/${t.userId}/freeze`, adm.userId, { reason: "freezing a frozen account" }); expect(again.status).toBe(409); expect(actions(t.userId)).toBe(1);
    const u = await send("POST", `/admin/users/${t.userId}/unfreeze`, adm.userId, { reason: "verified by phone, d1 test" });
    expect(u.status).toBe(200); expect(status(t.userId)).toBe("active"); expect(profileStatus(t.userId)).toBe("active"); expect(actions(t.userId)).toBe(2);
    expect((await send("POST", `/admin/users/${t.userId}/unfreeze`, adm.userId, { reason: "unfreezing an active account" })).status).toBe(409); expect(actions(t.userId)).toBe(2);
    expect(h.events.length - ev0).toBeGreaterThanOrEqual(2);
    expect(fingerprint()).toBe(before);   // no ledger entry, balance or transaction changed by any of it
  });

  it("CONCURRENT freezes of the same account: exactly one succeeds, the others are refused as already frozen, exactly one audit row", async () => {
    const adm = await staff("concurrent", { freeze_user: true }); const t = await createTestUser("d1-target3");
    const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => send("POST", `/admin/users/${t.userId}/freeze`, adm.userId, { reason: `concurrent freeze number ${i}` })));
    const codes = rs.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 200)).toHaveLength(1); expect(codes.filter((c) => c === 409)).toHaveLength(4);
    expect(actions(t.userId)).toBe(1); expect(status(t.userId)).toBe("frozen");
  });

  it("a CLOSED account is terminal: freeze and unfreeze are refused (409) and nothing changes", async () => {
    const adm = await staff("closed", { freeze_user: true }); const t = await createTestUser("d1-target4");
    sql(`update accounts set account_status='closed' where owner_id='${t.userId}' and owner_type='user'`);
    expect((await send("POST", `/admin/users/${t.userId}/freeze`, adm.userId, { reason: "freezing a closed account" })).status).toBe(409);
    expect((await send("POST", `/admin/users/${t.userId}/unfreeze`, adm.userId, { reason: "unfreezing a closed account" })).status).toBe(409);
    expect(status(t.userId)).toBe("closed"); expect(actions(t.userId)).toBe(0);
  });
});

d("W7/A5 routes through the real guard chain: an ordinary administrator, even with freeze_user, cannot use the frozen-debit authority", () => {
  it("no request can be created, listed as holder, approved or consumed without the authority key; no row, no money moves", async () => {
    const adm = await staff("ordinary", { freeze_user: true, manage_support: true }); const before = fingerprint();
    const rows0 = Number(first("select count(*) from frozen_debit_requests")); const ov0 = Number(first("select count(*) from account_restriction_overrides"));
    const mk = await send("POST", "/admin/frozen-debit/requests", adm.userId, { transactionId: randomUUID(), accountId: randomUUID(), amount: 100, reason: "an attempted frozen debit", evidenceReference: "REF-1", purpose: "test_purpose", destinationAccountId: randomUUID() });
    expect(mk.status).toBe(403); expect(mk.body.code).toBe("missing_permission");
    for (const [m, p] of [["POST", `/admin/frozen-debit/requests/${randomUUID()}/approve`], ["POST", `/admin/frozen-debit/requests/${randomUUID()}/consume`], ["GET", "/admin/frozen-debit/requests"]] as const) expect((await send(m, p, adm.userId, m === "GET" ? undefined : {})).status, p).toBe(403);
    expect(Number(first("select count(*) from frozen_debit_requests"))).toBe(rows0); expect(fingerprint()).toBe(before); expect(Number(first("select count(*) from account_restriction_overrides"))).toBe(ov0);
  });
});

d("INTEGRATED: route freeze, scheduled payout held, route unfreeze, payout released (D1 + M6a + OW-66 + A4 together)", () => {
  const PAYOUT = 2910;
  async function world() {
    const recipient = await createTestUser("d1-recipient"); const u = recipient.userId; const wallet = walletOf(u);
    const g = first(`insert into groups (name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned) values ('ZZ_OW92_D1_${rnd()}', '${u}', 1000, 'weekly', '2026-12-01', 'active', 1, 3, 5, 5) returning id`);
    const others = [await createTestUser("d1-m2"), await createTestUser("d1-m3")];
    const members = [u, ...others.map((o) => o.userId)];
    const mids = members.map((m) => first(`insert into group_members (group_id, user_id, role, status) values ('${g}', '${m}', 'member', 'active') returning id`));
    const acct = (type: string) => first(`insert into accounts (account_number, owner_id, owner_type, account_type, account_status, balance) values ('ZZ${rnd()}${rnd()}', '${g}', 'group', '${type}', 'active', 0) returning id`);
    const pool = acct("group_pool"); const ef = acct("group_emergency_fund");
    sql(`insert into group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) values ('${g}', 1, now() + interval '3 days', now() + interval '6 days', '${u}', 1, 'collecting')`);
    members.forEach((m, i) => sql(`with t as (insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values (gen_random_uuid(), 'FX-' || gen_random_uuid()::text, 'contribution', 'success', 1000, 'NGN', '${m}', jsonb_build_object('group_id', '${g}', 'cycle', 1)) returning id) insert into group_cycle_contributions (group_id, cycle_number, member_id, user_id, status, transaction_id) select '${g}', 1, '${mids[i]}', '${m}', 'paid_on_time', id from t`)   /* Pillar 3: the paid row carries its own contribution transaction */);
    sql(setBalanceViaLedgerSql(pool, PAYOUT));
    return { u, g, wallet, pool, ef };
  }
  const run = (w: { u: string; g: string }) => executeGroupPayout({ groupId: w.g, recipientUserId: w.u, idempotencyKey: `group-payout-${w.g}-cycle-1`, initiatedBy: null } as any) as Promise<any>;
  const payouts = (g: string) => sql(`select id||'|'||status from transactions where transaction_type='payout' and metadata->>'group_id'='${g}'`).split("\n").filter(Boolean);
  const holds = (g: string, s?: string) => Number(first(`select count(*) from group_payout_holds where group_id='${g}' ${s ? `and status='${s}'` : ""}`));

  it("the whole chain works through the real routes and the real engine, and the books balance throughout", async () => {
    const adm = await staff("integrated", { freeze_user: true }); const w = await world();
    expect((await send("POST", `/admin/users/${w.u}/freeze`, adm.userId, { reason: "integrated freeze scenario" })).status).toBe(200);
    expect(status(w.u)).toBe("frozen");
    const held = await run(w); expect(held.held).toBe(true); expect(held.httpStatus).toBe(423);
    expect(holds(w.g, "held")).toBe(1); expect(payouts(w.g)).toHaveLength(0); expect(bal(w.pool)).toBe(PAYOUT); expect(bal(w.wallet)).toBe(0);
    await Promise.all([run(w), run(w), run(w)]); expect(holds(w.g)).toBe(1); expect(payouts(w.g)).toHaveLength(0);
    expect((await send("POST", `/admin/users/${w.u}/unfreeze`, adm.userId, { reason: "integrated unfreeze scenario" })).status).toBe(200);
    expect(status(w.u)).toBe("active");
    const paid = await run(w); expect(paid.ok).toBe(true);
    await Promise.all([run(w), run(w)]);
    expect(payouts(w.g)).toHaveLength(1); expect(bal(w.wallet)).toBe(PAYOUT); expect(bal(w.pool)).toBe(0); expect(holds(w.g, "released")).toBe(1); expect(holds(w.g)).toBe(1);
    for (const a of [w.pool, w.wallet, w.ef]) expect(sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${a}'`)).toBe("true");
  });
});
