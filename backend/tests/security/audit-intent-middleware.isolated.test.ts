import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3 Batch 3: the Tier A route middleware (intent-first). auditReliable is faked so each outcome can be forced.
const calls = { intents: [] as Array<Record<string, unknown>>, completions: [] as Array<{ p: Record<string, unknown>; outcome: string; detail?: Record<string, unknown> }>, fail: false };
vi.mock("../../src/lib/auditReliable", () => ({
  auditIntentFirst: async (p: Record<string, unknown>) => { if (calls.fail) return { ok: false, error: "down" }; calls.intents.push(p); return { ok: true }; },
  auditCompletion: async (p: Record<string, unknown>, outcome: string, detail?: Record<string, unknown>) => { calls.completions.push({ p, outcome, detail }); },
}));
import { tierAIntent, requestKeyPart } from "../../src/middleware/auditIntent";

type Fake = { statusCode: number; body?: unknown; handlers: Record<string, () => void>; status: (c: number) => Fake; json: (b: unknown) => Fake; on: (e: string, f: () => void) => Fake };
const mkRes = (): Fake => { const r: Fake = { statusCode: 200, handlers: {}, status(c) { r.statusCode = c; return r; }, json(b) { r.body = b; return r; }, on(e, f) { r.handlers[e] = f; return r; } }; return r; };
const mkReq = (over: Record<string, unknown> = {}) => ({ userId: "11111111-1111-4111-8111-111111111111", method: "POST", baseUrl: "/admin", route: { path: "/kyc/:kycUserId/approve" }, params: { kycUserId: "22222222-2222-4222-8222-222222222222" }, body: {}, header: () => undefined, ...over }) as never;

beforeEach(() => { calls.intents = []; calls.completions = []; calls.fail = false; });

describe("tierAIntent: the intent is persisted BEFORE the handler runs", () => {
  it("success: records the intent (actor, action, target, route), then calls next", async () => {
    const next = vi.fn(); const res = mkRes();
    await tierAIntent("kyc_approve", { targetType: "user" })(mkReq(), res as never, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(calls.intents).toHaveLength(1);
    expect(calls.intents[0]).toMatchObject({ actionType: "tierA.kyc_approve", targetEntityType: "user", targetEntityId: "22222222-2222-4222-8222-222222222222", actorId: "11111111-1111-4111-8111-111111111111" });
    expect((calls.intents[0].metadata as { route: string }).route).toBe("/admin/kyc/:kycUserId/approve");
  });
  it("failure: 503 AUDIT_UNAVAILABLE and the handler is NEVER reached", async () => {
    calls.fail = true; const next = vi.fn(); const res = mkRes();
    await tierAIntent("kyc_approve")(mkReq(), res as never, next);
    expect(next).not.toHaveBeenCalled(); expect(res.statusCode).toBe(503); expect(JSON.stringify(res.body)).toContain("AUDIT_UNAVAILABLE");
  });
  it("no authenticated actor: 401, nothing recorded, handler not reached", async () => {
    const next = vi.fn(); const res = mkRes();
    await tierAIntent("x")(mkReq({ userId: undefined }), res as never, next);
    expect(next).not.toHaveBeenCalled(); expect(res.statusCode).toBe(401); expect(calls.intents).toHaveLength(0);
  });
});

describe("tierAIntent: completion and idempotency", () => {
  it("a 2xx response records 'completed', a 4xx/5xx records 'failed' with the HTTP status", async () => {
    for (const [code, outcome] of [[200, "completed"], [403, "failed"], [500, "failed"]] as const) {
      calls.completions = []; const res = mkRes(); await tierAIntent("kyc_approve")(mkReq(), res as never, vi.fn()); res.statusCode = code; res.handlers.finish();
      await Promise.resolve(); expect(calls.completions[0]).toMatchObject({ outcome, detail: { http: code } });
    }
  });
  it("the same client request id gives the same key (a retry is not a second operation); no id gives a different key each time", async () => {
    const k = async (body: Record<string, unknown>) => { calls.intents = []; await tierAIntent("kyc_approve")(mkReq({ body }), mkRes() as never, vi.fn()); return calls.intents[0].key; };
    expect(await k({ requestId: "req-abcdefgh-1" })).toBe(await k({ requestId: "req-abcdefgh-1" }));
    expect(await k({})).not.toBe(await k({}));
    expect(requestKeyPart(mkReq({ body: { requestId: "bad id!!@@ with spaces 123" } }))).toMatch(/^[A-Za-z0-9_.:-]+$/);
  });
});

describe("source guard: every Tier A route carries the middleware", () => {
  const SRC = path.join(__dirname, "..", "..", "src");
  const text = (f: string) => fs.readFileSync(path.join(SRC, f), "utf8");
  const required: Array<[string, string, string]> = [
    ["routes/admin.ts", "post", "/kyc/:kycUserId/approve"], ["routes/admin.ts", "post", "/kyc/:kycUserId/reject"],
    ["routes/adminRecovery.ts", "post", "/recovery-cases/:id/decision"], ["routes/adminRecovery.ts", "post", "/recovery-cases"], ["routes/adminRecovery.ts", "post", "/identity-conflicts/:id/resolve"],
    ["routes/admin.ts", "post", "/transactions/:txId/flag"],
    ["routes/admin.ts", "post", "/transactions/:txId/reverse"],
    ["routes/adminOps.ts", "post", "/payments/:transactionId/resolve"],
    ["routes/adminOps.ts", "post", "/payments/:transactionId/evidence"],
    ["routes/adminOps.ts", "post", "/payments/:transactionId/resolve-with-evidence"],
    ["routes/adminOps.ts", "post", "/approvals/:requestId/approve"],
    ["routes/adminOps.ts", "post", "/approvals/:requestId/reject"],
    ["routes/support.ts", "post", "/admin/chargebacks"],
    ["routes/admin.ts", "post", "/fees"],
    ["routes/admin.ts", "patch", "/fees/:ruleId"],
    ["routes/admin.ts", "post", "/risk-policies"],
    ["routes/admin.ts", "patch", "/risk-policies/:policyId"],
    ["routes/admin.ts", "post", "/referral-reward-policies"],
    ["routes/admin.ts", "patch", "/referral-reward-policies/:policyId"],
    ["routes/admin.ts", "post", "/broadcasts"],
    ["routes/admin.ts", "post", "/groups/create-seeded"],
    ["routes/admin.ts", "post", "/groups/:groupId/dissolve"],
    ["routes/admin.ts", "post", "/groups/:groupId/members/:memberId/remove-for-default"],
    ["routes/admin.ts", "post", "/groups/migrate/checkpoint/:checkpointId/leader"],
    ["routes/admin.ts", "post", "/groups/migrate/checkpoint/:checkpointId/activate"],
    ["routes/admin.ts", "post", "/aml/cases/:caseId/assign"],
    ["routes/admin.ts", "post", "/aml/cases/:caseId/resolve"],
    ["routes/admin.ts", "post", "/str-reports/:reportId/review"],
    ["routes/admin.ts", "post", "/str-reports/:reportId/mark-submitted"],
    ["routes/admin.ts", "post", "/fraud/flags/:flagId/resolve"],
    ["routes/admin.ts", "post", "/risk-flags/:flagId/resolve"],
    ["routes/support.ts", "get", "/admin/tickets/:ticketId"],
  ];
  it.each(required)("%s %s %s is registered with tierAIntent", (file, verb, route) => {
    const line = text(file).split(/\r?\n/).find(l => l.startsWith(`router.${verb}("${route}",`));
    expect(line, `route registration not found: ${verb} ${route}`).toBeTruthy();
    expect(line).toContain("tierAIntent(");
  });
});
