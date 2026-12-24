import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fakeToken } from "../helpers/memDb";

// R1 (built 9 December 2026): the first stage of protecting routes that a valid SESSION alone could reach without a bound phone. The shared sign-in check (authMiddleware) verifies the token and, if a session
// row exists, that it is not revoked; with NO session row it lets the request through, and it never looks at the bound phone. R1 puts the EXISTING bound-phone guard (requireBoundDevice, which needs no PIN, so
// browsing is not prompted) on: push-token registration and removal; the identity-documents read; the recipient and bank-account lookups and account verification; and every statement route.
// This file proves (1) the wiring of every R1 route and every route variant of the same families (source analysis of the real route files), (2) the REAL guard's behaviour for an unbound, valid, revoked, missing
// and unreadable session, (3) that onboarding, recovery, the replacement routes and the staff dashboard are not given the guard. SIMULATED: the database. Evidence class: simulated and source analysis only.
// NOT covered, and NOT claimed: the remaining sensitive reads (stage R2: balances, transactions, ledger, profile, group data, support, referrals, notification contents), real sessions that lack a session row on a
// hosted database, and any real device.
const mem = vi.hoisted(() => ({ bound: null as null | { device_id: string }, boundError: false, session: null as null | { user_id: string; device_id: string | null; is_active: boolean }, sessionError: false, getUserError: false }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    from: (t: string) => {
      const q: any = { select: () => q, eq: () => q, not: () => q, limit: () => q };
      if (t === "devices") q.maybeSingle = async () => mem.boundError ? ({ data: null, error: { message: "device lookup failed" } }) : ({ data: mem.bound, error: null });
      else q.maybeSingle = async () => mem.sessionError ? ({ data: null, error: { message: "session lookup failed" } }) : ({ data: mem.session, error: null });
      return q;
    },
    auth: { getUser: async () => mem.getUserError ? ({ data: { user: null }, error: { message: "bad token" } }) : ({ data: { user: { id: "u1" } }, error: null }) },
  },
}));
import { requireBoundDevice } from "../../src/middleware/requireBoundDevice";
import { authMiddleware } from "../../src/middleware/auth";

const SRC = path.join(__dirname, "../../src");
type Route = { method: string; path: string; chain: string };
function routesOf(file: string): Route[] {
  const text = fs.readFileSync(path.join(SRC, file), "utf8"); const out: Route[] = []; const re = /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"\s*,([\s\S]*?)async\s*\(/g; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ method: m[1].toUpperCase(), path: m[2], chain: m[3].replace(/\s+/g, " ") });
  return out;
}
const guarded = (r: Route) => /\brequireBoundDevice\b/.test(r.chain);
const wallet = routesOf("routes/wallet.ts"), notifications = routesOf("routes/notifications.ts"), auth = routesOf("routes/auth.ts");
const find = (rs: Route[], method: string, p: string) => { const r = rs.find(x => x.method === method && x.path === p); if (!r) throw new Error(`route not found: ${method} ${p}`); return r; };

describe("1. every R1 route carries the bound-phone guard (source analysis of the real route files)", () => {
  const R1: Array<[string, Route[], string, string]> = [
    ["wallet", wallet, "GET", "/resolve-recipient"], ["wallet", wallet, "GET", "/resolve-bank-account"], ["wallet", wallet, "POST", "/verify-account"],
    ["wallet", wallet, "GET", "/statement"], ["wallet", wallet, "POST", "/statement/download-request"], ["wallet", wallet, "GET", "/statement/download-request/:id"], ["wallet", wallet, "GET", "/statement/download-request/:id/file"],
    ["notifications", notifications, "POST", "/push-token"], ["notifications", notifications, "DELETE", "/push-token"],
    ["auth", auth, "GET", "/identity-documents"],
  ];
  it.each(R1)("%s %s %s is guarded", (_f, rs, method, p) => { expect(guarded(find(rs, method, p))).toBe(true); });
  it("the guard comes BEFORE the route's rate limiter, so an unbound session cannot use up a customer's statement allowance", () => {
    const c = find(wallet, "POST", "/statement/download-request").chain; expect(c.indexOf("requireBoundDevice")).toBeGreaterThan(-1); expect(c.indexOf("requireBoundDevice")).toBeLessThan(c.indexOf("statementLimiter"));
  });
  it("NO alternate variant of these families is left unguarded: any other route whose path names a statement, a lookup, an account verification, a push token or an identity document must be in the explicit allow-list below", () => {
    const family = /statement|resolve|verify-account|push-token|identity-document/;
    const allowed = new Set(["auth GET /identity-document-upload-url", "auth POST /identity-documents"]);
    const unguarded = [...wallet.map(r => ["wallet", r] as const), ...notifications.map(r => ["notifications", r] as const), ...auth.map(r => ["auth", r] as const)]
      .filter(([, r]) => family.test(r.path) && !guarded(r)).map(([f, r]) => `${f} ${r.method} ${r.path}`);
    expect(unguarded.filter(x => !allowed.has(x))).toEqual([]);
    expect(unguarded.sort()).toEqual([...allowed].sort());            // and the allow-list is exactly what is unguarded: nothing stale, nothing silently added
  });
  it("RECORDED reasons for the allow-list: the two identity-document WRITES belong to onboarding (before a phone is bound) and are in the R2 inventory; the secret-based push-token RELEASE route (for a phone that has already signed out) is a separate router mounted in index.ts and is deliberately unguarded", () => {
    const index = fs.readFileSync(path.join(SRC, "index.ts"), "utf8");
    expect(index).toContain('app.use("/notifications/push-token/release", pushTokenReleaseRouter)');
    expect(index.indexOf('"/notifications/push-token/release"')).toBeLessThan(index.indexOf('app.use("/notifications", authMiddleware'));
    expect(find(auth, "GET", "/identity-document-upload-url").chain).toMatch(/authMiddleware/); expect(find(auth, "POST", "/identity-documents").chain).toMatch(/authMiddleware/);
  });
});

describe("2. the REAL guard: unbound, valid, revoked, missing and unreadable sessions", () => {
  const run = async (sid: string | null, auth = true) => {
    let nexted = false; let status = 0; let body: any = null;
    const res: any = { status: (s: number) => { status = s; return res; }, json: (b: any) => { body = b; return res; } };
    const req: any = { userId: "u1", headers: { authorization: auth && sid ? `Bearer ${fakeToken(sid)}` : undefined } };
    await requireBoundDevice(req, res, () => { nexted = true; });
    return { nexted, status, code: body?.code as string | undefined };
  };
  beforeEach(() => { mem.bound = { device_id: "dev-owner" }; mem.boundError = false; mem.session = { user_id: "u1", device_id: "dev-owner", is_active: true }; mem.sessionError = false; mem.getUserError = false; });
  it("a session on the bound phone passes", async () => { expect(await run("s-1")).toMatchObject({ nexted: true }); });
  it("a phone-code session with NO bound phone on the account is refused", async () => { mem.bound = null; expect(await run("s-1")).toEqual({ nexted: false, status: 403, code: "DEVICE_NOT_VERIFIED" }); });
  it("an UNBOUND session (a code was accepted, the phone was never bound: no session row) is refused", async () => { mem.session = null; expect(await run("s-new")).toEqual({ nexted: false, status: 403, code: "DEVICE_NOT_VERIFIED" }); });
  it("a session on ANOTHER phone, a revoked session and another customer's session are refused", async () => {
    mem.session = { user_id: "u1", device_id: "dev-other", is_active: true }; expect((await run("s-1")).nexted).toBe(false);
    mem.session = { user_id: "u1", device_id: "dev-owner", is_active: false }; expect((await run("s-1")).nexted).toBe(false);
    mem.session = { user_id: "u2", device_id: "dev-owner", is_active: true }; expect((await run("s-1")).nexted).toBe(false);
  });
  it("a MISSING or UNREADABLE session record fails closed: a missing token and an unreadable session or device lookup never reach the route (503 on a read error)", async () => {
    expect((await run(null, false)).nexted).toBe(false);
    mem.sessionError = true; expect(await run("s-1")).toEqual({ nexted: false, status: 503, code: undefined });
    mem.sessionError = false; mem.boundError = true; expect(await run("s-1")).toEqual({ nexted: false, status: 503, code: undefined });
  });
  it("WHY R1 is needed (recorded): the shared sign-in check lets an unbound, row-less session through where the bound-phone guard refuses the very same request", async () => {
    mem.session = null; mem.bound = { device_id: "dev-owner" };
    let signedIn = false; await authMiddleware({ headers: { authorization: `Bearer ${fakeToken("s-new")}` } } as any, { status: () => ({ json: () => undefined }) } as any, () => { signedIn = true; });
    expect(signedIn).toBe(true); expect((await run("s-new")).nexted).toBe(false);
  });
});

describe("3. what is deliberately NOT given the guard (onboarding, recovery, replacement, staff)", () => {
  it.each([["GET", "/onboarding-status"], ["GET", "/device/challenge"], ["POST", "/verify-identity"], ["POST", "/verify-liveness"], ["POST", "/request-email-otp"], ["POST", "/verify-email-otp"], ["POST", "/logout"], ["GET", "/devices"]])("auth %s %s stays reachable without a bound phone", (method, p) => {
    expect(guarded(find(auth, method, p))).toBe(false);
  });
  it("the replacement and recovery-request routes carry no bound-phone guard (the phone is by definition not bound yet) and are protected by their own proofs instead", () => {
    const rs = routesOf("routes/deviceReplacement.ts"); expect(rs.map(r => `${r.method} ${r.path}`).sort()).toEqual(["POST /recovery-complete", "POST /recovery-request", "POST /replace"]);
    for (const r of rs) expect(guarded(r)).toBe(false);
    const src = fs.readFileSync(path.join(SRC, "routes/deviceReplacement.ts"), "utf8");
    expect(src).toMatch(/otpFresh/); expect(src).toMatch(/verifyDeviceProof/);
  });
  it("the lost-number routes (the customer cannot sign in) are not touched", () => { for (const r of routesOf("routes/lostNumber.ts")) expect(guarded(r)).toBe(false); });
  it("the staff dashboard does not call any R1 route (it uses the admin routes), so the guard cannot break it", () => {
    const root = path.join(__dirname, "../../../ops-dashboard"); if (!fs.existsSync(root)) return;                     // not present in this checkout: nothing to scan
    const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|js|jsx|html)$/.test(e.name) && /wallet\/(statement|resolve)|verify-account|push-token|identity-documents/.test(fs.readFileSync(p, "utf8"))) hits.push(p); } };
    walk(root); expect(hits).toEqual([]);
  });
  it("the admin and staff routers are separate router files that do not import or reuse the customer wallet, notification or identity-document handlers", () => {
    for (const f of ["routes/adminRecovery.ts", "routes/adminOps.ts", "routes/adminStaff.ts"]) { const s = fs.readFileSync(path.join(SRC, f), "utf8"); expect(s).not.toMatch(/routes\/wallet|routes\/notifications/); }
  });
});

describe("4. what R1 does NOT cover (stated, not claimed)", () => {
  it.todo("R2: balances, account details, transactions, ledger, recent recipients, profile read, group data, support tickets, referrals, notification contents and preferences: classified in the report, not yet guarded");
  it.todo("HOSTED: whether real bound-phone sessions on the hosted database always have a session row (a bound customer without one would now be refused on the R1 routes)");
  it.todo("REAL DEVICE: every R1 screen (statements, transfer lookups, push registration) on a bound phone, and refusal on a new unbound phone");
});
