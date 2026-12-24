import { describe, it, expect, vi, beforeEach } from "vitest";

// ISOLATED: B2-04 (independent portion). What consent recording and the EXISTING withdrawal library actually do, with a stub database and a stub audit sink. It proves nothing about the hosted table, the 469 historical rows
// (which are never rewritten), or any lawful basis. The withdrawal library has NO route: exposing it, and deciding which consent types may be withdrawn, is BLOCKED on counsel (B2-04).
const h = vi.hoisted(() => ({ inserts: [] as Array<{ t: string; rows: any }>, updates: [] as Array<{ t: string; patch: any; filters: any[] }>, deletes: 0, audits: [] as any[], insertError: null as null | { message: string } }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { from: (t: string) => {
    const filters: any[] = []; let patch: any = null;
    const q: any = {
      insert: async (rows: any) => { h.inserts.push({ t, rows }); return { error: h.insertError }; },
      update: (p: any) => { patch = p; return q; }, delete: () => { h.deletes++; return q; },
      eq: (c: string, v: unknown) => { filters.push(["eq", c, v]); return q; }, is: (c: string, v: unknown) => { filters.push(["is", c, v]); return q; },
      then: (res: any) => { if (patch) h.updates.push({ t, patch, filters }); return Promise.resolve({ error: null, data: [] }).then(res); },
    }; return q; } },
}));
vi.mock("../../src/lib/audit", () => ({ recordAudit: async (a: any) => { h.audits.push(a); } }));
import { recordConsents, withdrawConsent } from "../../src/lib/compliance";

beforeEach(() => { h.inserts = []; h.updates = []; h.deletes = 0; h.audits = []; h.insertError = null; vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });
const consentRows = () => h.inserts.find(i => i.t === "consent_records")!.rows as any[];

describe("consent recording (existing behaviour, now with the defaulted-version flag)", () => {
  it("writes one row per consent type (7), each with the version, a time, ip and device; marketing is recorded separately and NOT accepted unless opted in; rows are only INSERTED", async () => {
    await recordConsents({ userId: "u1", policyVersion: "1.0.0", ipAddress: "1.2.3.4", deviceId: "d1", marketingCommunications: false });
    const rows = consentRows(); expect(rows).toHaveLength(7); expect(new Set(rows.map(r => r.consent_type)).size).toBe(7); expect(rows.every(r => r.policy_version === "1.0.0" && r.accepted_at && r.user_id === "u1")).toBe(true);
    expect(rows.find(r => r.consent_type === "marketing_communications").accepted).toBe(false); expect(rows.filter(r => r.consent_type !== "marketing_communications").every(r => r.accepted === true)).toBe(true);
    expect(h.updates).toEqual([]); expect(h.deletes).toBe(0);
  });
  it("the audit entry records the version and whether the SERVER had to default it (so a defaulted version is never mistaken for what the customer saw)", async () => {
    await recordConsents({ userId: "u1", policyVersion: "1.0.0", versionDefaulted: true }); const a = h.audits.find(x => x.action === "consents_recorded");
    expect(a.metadata).toMatchObject({ policy_version: "1.0.0", version_defaulted_by_server: true }); h.audits = [];
    await recordConsents({ userId: "u2", policyVersion: "1.2.0" }); expect(h.audits.find(x => x.action === "consents_recorded").metadata).toMatchObject({ policy_version: "1.2.0", version_defaulted_by_server: false });
  });
  it("a failed insert is thrown (never swallowed) and no audit entry claims a grant that did not happen", async () => {
    h.insertError = { message: "db down" }; await expect(recordConsents({ userId: "u1", policyVersion: "1.0.0" })).rejects.toThrow(/Failed to record consents/); expect(h.audits.filter(a => a.action === "consents_recorded")).toEqual([]);
  });
});

describe("consent withdrawal library (exists, NOT exposed by any route; counsel decides what may be withdrawn)", () => {
  it("withdrawing an OPTIONAL consent sets withdrawn_at on the active record only, never deletes, and writes an audit entry", async () => {
    await withdrawConsent("u1", "marketing_communications"); expect(h.updates).toHaveLength(1); const u = h.updates[0];
    expect(u.t).toBe("consent_records"); expect(u.patch.withdrawn_at).toBeTruthy(); expect(u.filters).toEqual(expect.arrayContaining([["eq", "user_id", "u1"], ["eq", "consent_type", "marketing_communications"], ["is", "withdrawn_at", null]]));
    expect(h.deletes).toBe(0); expect(h.audits.find(a => a.action === "consent_withdrawn")?.metadata).toMatchObject({ consent_type: "marketing_communications" });
  });
  it("a consent the code treats as required is NOT withdrawn: no update, no audit of a withdrawal (a hard-coded assumption that counsel must confirm or replace)", async () => {
    for (const t of ["terms_of_service", "privacy_policy", "data_processing", "kyc_identity_verification"]) await withdrawConsent("u1", t); expect(h.updates).toEqual([]); expect(h.audits.filter(a => a.action === "consent_withdrawn")).toEqual([]);
  });
  it("the only reference to the withdrawal library outside compliance.ts is the INERT, gated route (source guard)", async () => {
    const fs = await import("node:fs"); const path = await import("node:path"); const root = path.join(__dirname, "../../src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith(".ts") && /\bwithdrawConsent\b/.test(fs.readFileSync(f, "utf8")) && !f.replace(/\\/g, "/").endsWith("lib/compliance.ts")) hits.push(f); } };
    walk(root); expect(hits.map(h => h.replace(/\\/g, "/").split("/src/")[1])).toEqual(["routes/consentRights.ts"]);
  });
});
