import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED: B2-04 consent withdrawal route: PREPARED AND INERT (BLOCKED — COUNSEL). Proves it does nothing unless explicitly configured, never deletes, and honours the allowlist. It proves NOTHING about which consents may lawfully be withdrawn.
const calls = vi.hoisted(() => ({ withdrawn: [] as Array<[string, string]> }));
vi.mock("../../src/lib/compliance", () => ({ withdrawConsent: async (u: string, t: string) => { calls.withdrawn.push([u, t]); } }));
import router from "../../src/routes/consentRights";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/consent", (req: any, _res, next) => { req.userId = "u1"; next(); }, router); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; r(); }); }); });
afterAll(() => server?.close());
beforeEach(() => { calls.withdrawn = []; delete process.env.CONSENT_WITHDRAWAL_ENABLED; delete process.env.CONSENT_WITHDRAWABLE_TYPES; });
afterEach(() => { delete process.env.CONSENT_WITHDRAWAL_ENABLED; delete process.env.CONSENT_WITHDRAWABLE_TYPES; });
const post = (body: unknown) => fetch(base + "/consent/withdraw", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("consent withdrawal route is inert by default", () => {
  it("disabled (the default): 503 and NO withdrawal, whatever is asked", async () => { for (const t of ["marketing_communications", "privacy_policy", "anything"]) { const r = await post({ consentType: t }); expect([r.status, (await r.json() as any).code]).toEqual([503, "CONSENT_WITHDRAWAL_NOT_AVAILABLE"]); } expect(calls.withdrawn).toEqual([]); });
  it("enabled but the allowlist is EMPTY (the default): nothing is withdrawable (422)", async () => { process.env.CONSENT_WITHDRAWAL_ENABLED = "true"; const r = await post({ consentType: "marketing_communications" }); expect([r.status, (await r.json() as any).code]).toEqual([422, "CONSENT_TYPE_NOT_WITHDRAWABLE"]); expect(calls.withdrawn).toEqual([]); });
  it("enabled and the type is listed by configuration: the library is called for THIS user and THIS type only", async () => {
    process.env.CONSENT_WITHDRAWAL_ENABLED = "true"; process.env.CONSENT_WITHDRAWABLE_TYPES = " marketing_communications , liveness_biometric "; const r = await post({ consentType: "marketing_communications" }); expect(r.status).toBe(200); expect(calls.withdrawn).toEqual([["u1", "marketing_communications"]]);
  });
  it("a type not on the list, a missing type and a non-string type are refused", async () => {
    process.env.CONSENT_WITHDRAWAL_ENABLED = "true"; process.env.CONSENT_WITHDRAWABLE_TYPES = "marketing_communications";
    for (const body of [{ consentType: "privacy_policy" }, {}, { consentType: 5 }, { consentType: ["marketing_communications"] }]) expect((await post(body)).status).toBe(422); expect(calls.withdrawn).toEqual([]);
  });
  it("the enabling switch must be exactly 'true'", async () => { for (const v of ["1", "yes", "TRUE", ""]) { process.env.CONSENT_WITHDRAWAL_ENABLED = v; process.env.CONSENT_WITHDRAWABLE_TYPES = "marketing_communications"; expect((await post({ consentType: "marketing_communications" })).status).toBe(503); } expect(calls.withdrawn).toEqual([]); });
  it("the route file never deletes or rewrites history (source guard)", async () => { const fs = await import("node:fs"); const path = await import("node:path"); const src = fs.readFileSync(path.join(__dirname, "../../src/routes/consentRights.ts"), "utf8"); expect(src).not.toMatch(/\.delete\(|\.update\(|\.insert\(/); expect(src).toContain("BLOCKED — COUNSEL"); });
});
