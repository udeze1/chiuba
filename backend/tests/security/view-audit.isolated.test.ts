import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// FG-15 (founder decision, 8 December 2026): reports and cases are refused when the view cannot be logged; flag views are given only with the failure kept, an alert and a plain warning, and refused when
// it can be kept nowhere. The REAL admin routes and audit library; SIMULATED: the database, staff identity, alert delivery.
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, auditDown: false, fallbackDown: false, alertUnreachable: false, pages: [] as unknown[] }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const from = (t: string) => { if (t === "admin_audit_fallback" && mem.fallbackDown) return { insert: async () => ({ error: { message: "down", code: "08006" } }) }; if (t === "admin_actions" && mem.auditDown) return { insert: () => ({ then: (r: (v: unknown) => unknown) => Promise.resolve({ error: { message: "down", code: "08006" } }).then(r), select: () => ({ maybeSingle: async () => ({ data: null, error: { message: "down", code: "08006" } }), single: async () => ({ data: null, error: { message: "down", code: "08006" } }) }) }) }; return mem.db.from(t); };
  const supabase = { from, rpc: (fn: string, args: Record<string, unknown>) => mem.db.rpc(fn, args), auth: { admin: {} } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (...a: unknown[]) => { mem.pages.push(a); return { reachedAnyone: !mem.alertUnreachable }; } }));
import admin from "../../src/routes/admin";
import { resetAuditPagingForTests } from "../../src/lib/auditReliable";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use("/admin", (req, _r, n) => { Object.assign(req, { userId: "staff-1", adminRole: { name: "o", permissions: { "*": true, manage_aml_cases: true, review_str: true } } }); n(); }, admin); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { mem.db.reset(); mem.auditDown = false; mem.fallbackDown = false; mem.alertUnreachable = false; delete process.env.AUDIT_FALLBACK_FILE; mem.pages = []; resetAuditPagingForTests(); mem.db.rows("fraud_flags").push({ id: "f1", user_id: "u1", status: "open", severity: 3 }); });
const get = async (p: string) => { const r = await fetch(base + "/admin" + p); return { status: r.status, body: await r.json() as Record<string, unknown> }; };

describe("recording who looked", () => {
  it.each([["/fraud/flags", "view_fraud_flags"], ["/risk-flags", "view_risk_flags"], ["/aml/cases", "view_aml_cases"]])("%s writes an audit record", async (path, action) => {
    const r = await get(path); expect(r.status).toBe(200);
    expect(mem.db.rows("admin_actions").map(a => a.action_type)).toContain(action);
  });
  it("answers say the view was recorded", async () => { expect((await get("/fraud/flags")).body.auditRecorded).toBe(true); });
  it("audit table unreachable, flags: given, plainly marked NOT recorded, kept in the fallback and paged", async () => {
    mem.auditDown = true; const r = await get("/fraud/flags");
    expect(r.status).toBe(200); expect(r.body.auditRecorded).toBe(false); expect(String(r.body.auditWarning)).toMatch(/NOT recorded/); expect(mem.db.rows("admin_audit_fallback").length).toBe(1);
    await new Promise(res => setTimeout(res, 50)); expect(mem.pages.length).toBe(1);
  });
  it.each(["/aml/cases", "/str-reports", "/str-reports/r1"])("audit table unreachable, %s: REFUSED with no data", async (path) => {
    mem.db.rows("aml_cases").push({ id: "c1", reason: "SECRET-CASE" }); mem.db.rows("str_reports").push({ id: "r1", reason: "SECRET-REPORT" }); mem.auditDown = true;
    const r = await get(path); expect(r.status).toBe(503); expect(r.body.code).toBe("AUDIT_UNAVAILABLE"); expect(JSON.stringify(r.body)).not.toMatch(/SECRET/);
  });
  it("the record can be kept nowhere: flags are refused too", async () => {
    mem.auditDown = true; mem.fallbackDown = true; process.env.AUDIT_FALLBACK_FILE = __dirname;      // a directory: the file fallback fails as well
    const r = await get("/fraud/flags"); expect(r.status).toBe(503); expect(r.body.flags).toBeUndefined();
  });
  it("the failure is kept but the alert reaches NO operator: flags are refused, on every attempt", async () => {
    mem.auditDown = true; mem.alertUnreachable = true;
    for (let i = 0; i < 2; i++) { const r = await get("/fraud/flags"); expect(r.status).toBe(503); expect(r.body.flags).toBeUndefined(); expect(String(r.body.error)).toMatch(/phone the operations lead/); }
    expect(mem.pages.length).toBe(2);
  });
  it("a second view inside the alert window relies on the alert already accepted", async () => {
    mem.auditDown = true; expect((await get("/fraud/flags")).status).toBe(200); expect((await get("/fraud/flags")).status).toBe(200); expect(mem.pages.length).toBe(1);
  });
  it("SOURCE GUARD: withheld cases are not described as a role restriction", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    expect(fs.readFileSync(path.resolve(__dirname, "../../../ops-dashboard/src/pages/PersonDetailPage.tsx"), "utf8")).toMatch(/data.aml.withheld ?/);
  });
  it("SOURCE GUARD: the dashboard shows the warning to the operator", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    expect(fs.readFileSync(path.resolve(__dirname, "../../../ops-dashboard/src/lib/apiClient.ts"), "utf8")).toMatch(/auditRecorded === false[\s\S]{0,200}window\.alert\(data\.auditWarning\)/);
  });
});
