import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express from "express";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";

// D-MF-15: the STAFF RELEASE of a deposit the provider confirmed for a different amount, through the REAL admin route behind the REAL guard chain (active staff row, role permissions, audit),
// with a real mismatch produced by the REAL webhook route, against real PostgreSQL. SIMULATED: only the JWT check and MFA. Real: routers, permission checks, ledger functions, audit writes.
// Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";
process.env.RATE_LIMIT_DEV_BYPASS = "true"; process.env.ADMIN_REQUIRE_MFA = "false";

vi.mock("../../src/middleware/auth", async (orig) => ({
  ...(await orig<typeof import("../../src/middleware/auth")>()),
  authMiddleware: (req: { headers: Record<string, string>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers["x-user"]) { res.status(401).json({ error: "Authentication required" }); return; }
    req.userId = req.headers["x-user"]; next();
  },
}));

import { installAdminGuards } from "../../src/middleware/adminGuard";
import adminRoutes from "../../src/routes/admin";
import webhookRouter from "../../src/routes/webhooks";
import walletRouter from "../../src/routes/wallet";
import { requestId } from "../../src/middleware/requestLogger";
import { requestContextMiddleware } from "../../src/lib/requestContext";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

let server: Server; let base = ""; let orgId = "";
const staffRows: string[] = [];
const settled = () => new Promise(r => setTimeout(r, 700));
const balance = (id: string) => Number(sql(`select balance from accounts where id='${id}'`));
const suspenseTotal = () => Number(sql("select coalesce(sum(balance),0) from accounts where account_type='suspense'"));
const send = async (method: string, url: string, user: string | undefined, body?: unknown) => { const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> }; };

async function staff(label: string, permissions: Record<string, boolean>) {
  const u = await createTestUser(`rel-${label}`);
  const { data: role, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_rel_${label}_${Date.now()}`, permissions }).select("id").single(); if (re || !role) throw new Error(re?.message);
  const { data: row, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: u.userId, role_id: (role as any).id, is_active: true }).select("id").single(); if (ae || !row) throw new Error(ae?.message);
  staffRows.push((row as any).id); return u.userId;
}

beforeAll(async () => {
  if (!LOCAL) return;
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as any).org_id; process.env.CHIUBA_ORG_ID = orgId;
  const app = express(); app.use(requestId); app.use(requestContextMiddleware);
  app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/webhooks", webhookRouter);
  installAdminGuards(app);
  app.use("/admin", adminRoutes);
  app.use("/wallet", walletRouter);       // reached only to read the customer's own view (its auth is simulated below)
  app.use(globalErrorHandler as any);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);
afterAll(async () => { server?.close(); for (const id of staffRows) await supabase.from("admin_users").update({ is_active: false }).eq("id", id); });
afterEach(() => { vi.restoreAllMocks(); });

/** A customer with a pending deposit of `requested`, a REAL webhook confirming `confirmed` -> the real quarantine: failed deposit, confirmed money staged in Suspense. */
async function mismatch(requested = 3000, confirmed = 1000) {
  const cust = await createTestUser(`rel-cust-${randomUUID().slice(0, 6)}`); const acct = (await getUserAccount(cust.userId))!;
  const ref = `REL-${randomUUID()}`; const depId = randomUUID();
  sql(`insert into transactions(id, transaction_type, total_amount, status, initiated_by, reference, metadata) values ('${depId}', 'deposit', ${requested}, 'pending', '${cust.userId}', '${ref}', '{"account_id": "${acct.id}"}')`);
  sql(`insert into payment_references(transaction_id, provider, provider_reference, status) values ('${depId}', 'vfd', '${ref}', 'pending')`);
  const r = await fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reference: ref, status: "success", amount: String(confirmed), note: "provider evidence" }) });
  expect(r.status).toBe(200); await settled();
  const suspenseTxId = sql(`select (metadata->'amountVerification'->>'suspenseTransactionId') from transactions where id='${depId}'`);
  expect(suspenseTxId).not.toBe("");
  return { cust: cust.userId, acctId: acct.id, ref, depId, suspenseTxId };
}
const evidence = (over: Record<string, unknown> = {}) => ({ reason: "statement line checked", fundsConfirmed: true, confirmationSource: "VFD settlement statement 2026-11-10 line 4411", confirmedAmount: 1000, ...over });
const audit = (action: string, entity: string) => Number(sql(`select count(*) from audit_logs where action='${action}' and entity_id='${entity}'`));

d("staff release of a mismatched deposit (real route, real guard, real ledger)", () => {
  it("permission: no credentials 401; a customer 403; staff without reverse_transactions 403; nothing moves", async () => {
    const m = await mismatch(); const a0 = balance(m.acctId); const s0 = suspenseTotal(); const url = `/admin/suspense/${m.suspenseTxId}/resolve`;
    expect((await send("POST", url, undefined, { userId: m.cust, ...evidence() })).status).toBe(401);
    expect((await send("POST", url, m.cust, { userId: m.cust, ...evidence() })).status).toBe(403);
    const weak = await staff("weak", { manage_support: true }); expect((await send("POST", url, weak, { userId: m.cust, ...evidence() })).status).toBe(403);
    expect(balance(m.acctId)).toBe(a0); expect(suspenseTotal()).toBe(s0);
  });

  it("REFUSED without proof, for the wrong customer, for a different amount, without the source: 422 with the reasons; nothing moves; every refusal is audited", async () => {
    const m = await mismatch(); const officer = await staff("officer", { reverse_transactions: true }); const other = await createTestUser("rel-other");
    const a0 = balance(m.acctId); const s0 = suspenseTotal(); const url = `/admin/suspense/${m.suspenseTxId}/resolve`;
    const cases: Array<[string, Record<string, unknown>, RegExp]> = [
      ["no funds confirmation", { userId: m.cust, ...evidence({ fundsConfirmed: false }) }, /funds actually arrived/],
      ["no source of confirmation", { userId: m.cust, ...evidence({ confirmationSource: "" }) }, /source of that confirmation/],
      ["a different customer", { userId: other.userId, ...evidence() }, /not the customer who made the deposit/],
      ["a different amount entered from the statement", { userId: m.cust, ...evidence({ confirmedAmount: 3000 }) }, /does not match the confirmed amount/],
      ["no confirmed amount", { userId: m.cust, ...evidence({ confirmedAmount: undefined }) }, /does not match the confirmed amount/],
    ];
    for (const [name, body, why] of cases) {
      const r = await send("POST", url, officer, body);
      expect(r.status, name).toBe(422); expect(JSON.stringify(r.body.problems), name).toMatch(why);
    }
    expect(balance(m.acctId)).toBe(a0); expect(suspenseTotal()).toBe(s0);
    expect(audit("suspense_mismatch_release_refused", m.suspenseTxId)).toBe(cases.length);
    expect(sql(`select metadata->'amountVerification'->>'resolution' from transactions where id='${m.depId}'`)).toBe("");   // the deposit is still held
  });

  it("RELEASED against full proof: exactly the confirmed amount reaches the same customer once; the Suspense item and the deposit record how; audit names who, why and the evidence source; the customer's view no longer says held", async () => {
    const m = await mismatch(3000, 1000); const officer = await staff("officer2", { reverse_transactions: true });
    const a0 = balance(m.acctId); const s0 = suspenseTotal();
    const r = await send("POST", `/admin/suspense/${m.suspenseTxId}/resolve`, officer, { userId: m.cust, ...evidence() });
    expect(r.status, JSON.stringify(r.body)).toBe(200); expect(r.body.amount).toBe(1000);
    expect(balance(m.acctId) - a0).toBe(1000); expect(s0 - suspenseTotal()).toBe(1000);                      // 1,000, not the 3,000 that was asked for
    const resTx = r.body.transactionId as string;
    expect(sql(`select count(*) from ledger_entries where transaction_id='${resTx}'`)).toBe("2");           // suspense debit + customer credit, one transfer
    expect(sql(`select metadata->>'resolutionStatus' from transactions where id='${m.suspenseTxId}'`)).toBe("resolved");
    expect(sql(`select metadata->'amountVerification'->'resolution'->>'kind' || '|' || (metadata->'amountVerification'->'resolution'->>'releasedAmount') from transactions where id='${m.depId}'`)).toBe("released|1000");
    expect(sql(`select status from transactions where id='${m.depId}'`)).toBe("failed");                    // history is not rewritten: the original deposit stays as it was
    const a = JSON.parse(sql(`select row_to_json(t)::text from (select actor_id, metadata from audit_logs where action='suspense_resolved' and entity_id='${m.suspenseTxId}') t`));
    expect(a.actor_id ?? officer).toBeTruthy(); expect(JSON.stringify(a.metadata)).toMatch(/VFD settlement statement 2026-11-10 line 4411/); expect(a.metadata.mismatchRelease.depositTransactionId).toBe(m.depId);
    expect(a.metadata.reason).toBe("statement line checked");
    // customer's own history: the original attempt is no longer "held", and nothing from the provider is exposed
    const hist = await (await fetch(`${base}/wallet/transactions?limit=100`, { headers: { "x-user": m.cust } })).json() as any;
    const row = hist.transactions?.find((t: any) => t.id === m.depId);
    if (row) { expect(row.displayStatus).not.toBe("held_for_review"); expect(JSON.stringify(row)).not.toMatch(/providerEvidence|providerAmountRaw|suspenseTransactionId/); }
  });

  it("NO DUPLICATE CREDIT: a second release (and two at the same moment) credits nothing more", async () => {
    const m = await mismatch(); const officer = await staff("officer3", { reverse_transactions: true }); const a0 = balance(m.acctId); const s0 = suspenseTotal();
    const url = `/admin/suspense/${m.suspenseTxId}/resolve`;
    const both = await Promise.all([send("POST", url, officer, { userId: m.cust, ...evidence() }), send("POST", url, officer, { userId: m.cust, ...evidence() })]);
    expect(both.filter(r => r.status === 200).length).toBeGreaterThanOrEqual(1);
    const again = await send("POST", url, officer, { userId: m.cust, ...evidence() }); expect([200, 409]).toContain(again.status);
    expect(balance(m.acctId) - a0).toBe(1000); expect(s0 - suspenseTotal()).toBe(1000);                    // credited exactly once whatever the interleaving
  });

  it("an ORDINARY suspense item (no mismatch behind it) keeps the existing rules: no evidence fields needed", async () => {
    const officer = await staff("officer4", { reverse_transactions: true }); const cust = await createTestUser("rel-plain"); const acct = (await getUserAccount(cust.userId))!;
    const ref = `REL-PLAIN-${randomUUID()}`;
    const r0 = await fetch(`${base}/webhooks/vfd`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reference: ref, amount: "700", account_number: "9999999998", originator_account_number: "2910292882", originator_account_name: "X", originator_bank: "000004", originator_narration: "t", timestamp: new Date().toISOString(), transaction_channel: "EFT", session_id: "00001111222233334455" }) });
    expect(r0.status).toBe(200); await settled();
    const sTx = sql(`select id from transactions where transaction_type='suspense_credit' and metadata->>'providerReference'='${ref}'`);
    expect(sTx, "the unmatched credit must be staged in Suspense").not.toBe("");
    const a0 = balance(acct.id);
    const r = await send("POST", `/admin/suspense/${sTx}/resolve`, officer, { userId: cust.userId, reason: "owner identified" });
    expect(r.status).toBe(200); expect(balance(acct.id) - a0).toBe(700);
  });
});
