import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// R-01 (Day 106) ISOLATED pin for the GATED suspense refund router (routes/adminSuspenseRefund.ts). It is a deliberate, disclosed alternate to the PAUSED handler that stays in routes/admin.ts (pinned separately
// by suspense-refund-paused.isolated.test.ts). Proves: with the gate OFF (the default and the shipped state) the router does nothing and the request falls through; with the gate ON it still enforces the permission,
// and delegates only to the corrected lifecycle handlers; and that admin.ts mounts it BEFORE the paused handler without altering that handler.
const calls = { refund: 0, statusCheck: 0 };
vi.mock("../../src/lib/suspenseRefundRoute", () => ({
  handleSuspenseRefund: async (_req: any, res: any) => { calls.refund++; res.status(200).json({ via: "refund" }); },
  handleSuspenseRefundStatusCheck: async (_req: any, res: any) => { calls.statusCheck++; res.status(200).json({ via: "status-check" }); },
}));
vi.mock("../../src/lib/security", () => ({ hasPermission: (role: any, key: string) => !!role?.permissions?.[key] }));

import suspenseRefundRoutes from "../../src/routes/adminSuspenseRefund";

let server: Server; let base = "";
const start = async (perms: Record<string, boolean>) => {
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.adminRole = { permissions: perms }; next(); });
  app.use("/admin/suspense", suspenseRefundRoutes);
  app.post("/admin/suspense/:transactionId/refund", (_req, res) => { res.status(503).json({ paused: true }); });   // stands in for the paused handler in routes/admin.ts
  await new Promise<void>((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const post = async (body: unknown = {}) => { const r = await fetch(`${base}/admin/suspense/abc/refund`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
const prev = process.env.SUSPENSE_EXTERNAL_REFUND_ENABLED;
beforeEach(() => { calls.refund = 0; calls.statusCheck = 0; });
afterEach(async () => { if (server) await new Promise((r) => server.close(r)); if (prev === undefined) delete process.env.SUSPENSE_EXTERNAL_REFUND_ENABLED; else process.env.SUSPENSE_EXTERNAL_REFUND_ENABLED = prev; });

describe("gated suspense refund router", () => {
  it("gate OFF (unset, 'false', anything but 'true'): does nothing, falls through to the paused handler (503), no lifecycle code is even loaded", async () => {
    await start({ reverse_transactions: true });
    for (const v of [undefined, "false", "1", "TRUE", ""]) { if (v === undefined) delete process.env.SUSPENSE_EXTERNAL_REFUND_ENABLED; else process.env.SUSPENSE_EXTERNAL_REFUND_ENABLED = v; const r = await post({ reason: "x", bankCode: "058", bankAccountNumber: "0123456789" }); expect(r.status, String(v)).toBe(503); expect(r.body.paused).toBe(true); }
    expect(calls.refund + calls.statusCheck).toBe(0);
  });
  it("gate ON without the reverse_transactions permission: 403 and nothing is delegated", async () => {
    process.env.SUSPENSE_EXTERNAL_REFUND_ENABLED = "true"; await start({ manage_support: true });
    expect((await post({ reason: "x" })).status).toBe(403); expect(calls.refund + calls.statusCheck).toBe(0);
  });
  it("gate ON with the permission: the refund body goes to the refund handler; { statusCheck: true } goes to the status-check handler only", async () => {
    process.env.SUSPENSE_EXTERNAL_REFUND_ENABLED = "true"; await start({ reverse_transactions: true });
    expect((await post({ reason: "x" })).body.via).toBe("refund"); expect(calls).toEqual({ refund: 1, statusCheck: 0 });
    expect((await post({ statusCheck: true })).body.via).toBe("status-check"); expect(calls).toEqual({ refund: 1, statusCheck: 1 });
    expect((await post({ statusCheck: "true" })).body.via).toBe("refund");     // only the boolean true is a status check
  });
});

describe("source pins", () => {
  const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8").replace(/\r\n/g, "\n");
  it("admin.ts mounts the gated router BEFORE the paused handler, and the paused handler is still the only refund route there (no provider, no await, no database code)", () => {
    const src = read("src/routes/admin.ts");
    const mount = src.indexOf('router.use("/suspense", suspenseRefundRoutes);'); const paused = src.indexOf('router.post("/suspense/:transactionId/refund"');
    expect(mount).toBeGreaterThan(-1); expect(paused).toBeGreaterThan(mount);
    expect(src.match(/router\.(post|put|patch)\(\s*"[^"]*refund[^"]*"/g)).toEqual(['router.post("/suspense/:transactionId/refund"']);
    const handler = src.slice(paused, src.indexOf("// GET /admin/ledger/:accountId/verify-chain"));
    expect(handler).not.toMatch(/supabase|await |paymentProvider|SUSREF/);
  });
  it("the gated router itself contains no provider, ledger or database code: it only checks the gate and the permission and delegates", () => {
    const src = read("src/routes/adminSuspenseRefund.ts").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/supabase|paymentProvider|\.rpc\(|\.insert\(|\.update\(|debitAccount|creditAccount|SUSREF/);
    expect(src).toMatch(/SUSPENSE_EXTERNAL_REFUND_ENABLED !== "true"\) \{ next\(\); return; \}/);
  });
  it("no other route file registers a refund-out", () => {
    const dir = path.resolve(__dirname, "../../src/routes");
    const hits = fs.readdirSync(dir).filter((f) => f.endsWith(".ts")).filter((f) => /router\.(post|put|patch)\(\s*"[^"]*refund[^"]*"/.test(fs.readFileSync(path.join(dir, f), "utf8")));
    expect(hits).toEqual(expect.arrayContaining(["admin.ts", "adminSuspenseRefund.ts"]));
    expect(hits.filter((h) => !["admin.ts", "adminSuspenseRefund.ts", "support.ts"].includes(h))).toEqual([]);   // support.ts, if listed: the chargeback refund (a different, already-reviewed flow)
  });
});
