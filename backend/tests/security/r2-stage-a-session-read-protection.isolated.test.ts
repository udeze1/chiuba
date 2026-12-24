import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fakeToken } from "../helpers/memDb";

// R2 STAGE A (built 9 December 2026 behind a switch that is OFF in the product): the existing bound-phone guard on individual high-sensitivity READ routes: wallet balance, account details, transactions, ledger,
// recent recipients (internal and external), account limits; group lists and details (mine, one group, schedule, emergency fund, follow-ups, member history, both reputation reads, the invitation link, join requests);
// utilities recent numbers and airtime schedules (read). This file proves, by SOURCE ANALYSIS of the real route files and by the REAL guard against a SIMULATED database: (1) exactly these routes carry the Stage A
// guard and no others; (2) the guard is a pass-through while the switch is off and IS the bound-phone guard when on; (3) unbound, row-less, revoked, other-phone, pending-replacement and failing-lookup sessions are
// refused, and a normal returning customer is not; (4) onboarding, the replacement and recovery routes, lost-number, invitation previews, support and the staff dashboard are untouched and the app's pre-binding
// screens never call a Stage A route. NOT shown: hosted session-row coverage (a bound customer whose session has no row would be refused once the switch is on), real devices, and every R2 route outside Stage A.
const mem = vi.hoisted(() => ({ bound: null as null | { device_id: string }, boundError: false, session: null as null | { user_id: string; device_id: string | null; is_active: boolean }, sessionError: false, reads: 0 }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { from: (t: string) => {
    const q: any = { select: () => q, eq: () => q, not: () => q, limit: () => q };
    q.maybeSingle = async () => { mem.reads++; return t === "devices" ? (mem.boundError ? { data: null, error: { message: "device lookup failed" } } : { data: mem.bound, error: null }) : (mem.sessionError ? { data: null, error: { message: "session lookup failed" } } : { data: mem.session, error: null }); };
    return q;
  } },
}));
import { requireBoundPhoneForReads } from "../../src/middleware/requireBoundPhoneForReads";
import { deviceReplacementPolicy } from "../../src/lib/deviceReplacementPolicy";

const SRC = path.join(__dirname, "../../src");
type Route = { method: string; path: string; chain: string };
function routesOf(file: string): Route[] {
  const text = fs.readFileSync(path.join(SRC, file), "utf8"); const out: Route[] = []; const re = /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"\s*,([\s\S]*?)async\s*\(/g; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ method: m[1].toUpperCase(), path: m[2], chain: m[3].replace(/\s+/g, " ") });
  return out;
}
const stageA = (r: Route) => /\brequireBoundPhoneForReads\b/.test(r.chain);
const r1 = (r: Route) => /\brequireBoundDevice\b/.test(r.chain);
const wallet = routesOf("routes/wallet.ts"), groups = routesOf("routes/groups.ts"), utilities = routesOf("routes/utilities.ts");
const find = (rs: Route[], method: string, p: string) => { const r = rs.find(x => x.method === method && x.path === p); if (!r) throw new Error(`route not found: ${method} ${p}`); return r; };

const STAGE_A: Array<[string, Route[], string]> = [
  ["wallet", wallet, "/balance"], ["wallet", wallet, "/account-details"], ["wallet", wallet, "/transactions"], ["wallet", wallet, "/ledger"], ["wallet", wallet, "/recent-recipients"], ["wallet", wallet, "/recent-external-recipients"], ["wallet", wallet, "/account-limits"],
  ["groups", groups, "/mine"], ["groups", groups, "/:groupId"], ["groups", groups, "/:groupId/schedule"], ["groups", groups, "/:groupId/emergency-fund"], ["groups", groups, "/:groupId/follow-ups"],
  ["groups", groups, "/:groupId/members/:memberId/history"], ["groups", groups, "/:groupId/my-reputation"], ["groups", groups, "/:groupId/members/:memberId/reputation"], ["groups", groups, "/:groupId/invitation-link"], ["groups", groups, "/:groupId/join-requests"],
  ["utilities", utilities, "/recent-numbers"], ["utilities", utilities, "/airtime/schedule"],
];

describe("1. exactly the Stage A routes carry the guard (source analysis of the real route files)", () => {
  it.each(STAGE_A)("%s GET %s is guarded", (_f, rs, p) => { expect(stageA(find(rs, "GET", p))).toBe(true); });
  it("NO OTHER route in these three routers carries the Stage A guard: the guarded set is exactly the 19 routes above (no router-wide enforcement)", () => {
    const all = [...wallet.map(r => `wallet ${r.method} ${r.path}`.toString() as string), ...groups.map(r => `groups ${r.method} ${r.path}`), ...utilities.map(r => `utilities ${r.method} ${r.path}`)];
    const guarded = [...wallet.filter(stageA).map(r => `wallet ${r.method} ${r.path}`), ...groups.filter(stageA).map(r => `groups ${r.method} ${r.path}`), ...utilities.filter(stageA).map(r => `utilities ${r.method} ${r.path}`)].sort();
    expect(guarded).toEqual(STAGE_A.map(([f, , p]) => `${f} GET ${p}`).sort()); expect(all.length).toBeGreaterThan(guarded.length);
    for (const f of ["routes/wallet.ts", "routes/groups.ts", "routes/utilities.ts"]) { expect(fs.readFileSync(path.join(SRC, f), "utf8")).not.toMatch(/router\.use\([^)]*requireBoundPhoneForReads/); }
  });
  it("the invitation-link read keeps its existing feature gate FIRST, then the guard", () => { const c = find(groups, "GET", "/:groupId/invitation-link").chain; expect(c.indexOf("blockIfInvitationsDisabled")).toBeLessThan(c.indexOf("requireBoundPhoneForReads")); });
  it("R1 is unchanged: every R1 route still carries the plain bound-phone guard, not the switchable one", () => {
    for (const [rs, p, method] of [[wallet, "/resolve-recipient", "GET"], [wallet, "/resolve-bank-account", "GET"], [wallet, "/verify-account", "POST"], [wallet, "/statement", "GET"], [wallet, "/statement/download-request", "POST"], [wallet, "/statement/download-request/:id", "GET"], [wallet, "/statement/download-request/:id/file", "GET"]] as const) {
      const r = find(rs as Route[], method, p); expect(r1(r)).toBe(true); expect(stageA(r)).toBe(false);
    }
  });
  it("RECORDED EXCEPTIONS (not guarded in Stage A, with the reason): the airtime schedule CANCEL is a write, not a read; group previews, discovery, my invitations and the contribution fee must stay available before sign-up and to a pending-replacement session; leader and member WRITES are the approved FG-35 decisions", () => {
    expect(stageA(find(utilities, "DELETE", "/airtime/schedule/:id"))).toBe(false);
    for (const p of ["/discover", "/:groupId/public-preview", "/invites/mine", "/contribution-fee", "/invite/:code/preview"]) expect(stageA(find(groups, "GET", p))).toBe(false);
    for (const [m, p] of [["POST", "/:groupId/invitation-links/revoke"], ["POST", "/:groupId/invitations/:memberId/cancel"], ["POST", "/join-requests/:memberId/reject"], ["POST", "/invites/:memberId/decline"], ["POST", "/invite-links/redeem"], ["POST", "/migration-confirmation/:checkpointId/confirm"]] as const) expect(stageA(find(groups, m, p))).toBe(false);
  });
});

describe("2. the guard: a pass-through while the switch is OFF, the bound-phone guard when ON", () => {
  const run = async (sid: string | null) => {
    let nexted = false; let status = 0; let code: string | undefined;
    const res: any = { status: (s: number) => { status = s; return res; }, json: (b: any) => { code = b?.code; return res; } };
    const req: any = { userId: "u1", headers: { authorization: sid ? `Bearer ${fakeToken(sid)}` : undefined } };
    await requireBoundPhoneForReads(req, res, () => { nexted = true; });
    return { nexted, status, code };
  };
  beforeEach(() => { mem.bound = { device_id: "dev-owner" }; mem.boundError = false; mem.session = { user_id: "u1", device_id: "dev-owner", is_active: true }; mem.sessionError = false; mem.reads = 0; });
  afterEach(() => { deviceReplacementPolicy.requireBoundPhoneForStageAReads = false; });
  it("the switch is OFF in the product", () => { expect(deviceReplacementPolicy.requireBoundPhoneForStageAReads).toBe(false); expect(deviceReplacementPolicy.requirePinForReplacement).toBe(false); expect(deviceReplacementPolicy.allowUnboundRecoveryRequests).toBe(false); });
  it("OFF: every session passes untouched and the database is never read (today's behaviour exactly), even one with no bound phone, no session row, or a revoked session", async () => {
    mem.bound = null; mem.session = null; expect(await run("s-new")).toMatchObject({ nexted: true }); mem.session = { user_id: "u1", device_id: "x", is_active: false }; expect((await run("s-1")).nexted).toBe(true); expect(mem.reads).toBe(0);
  });
  describe("ON", () => {
    beforeEach(() => { deviceReplacementPolicy.requireBoundPhoneForStageAReads = true; });
    it("a NORMAL RETURNING customer (a session on the bound phone) passes", async () => { expect(await run("s-1")).toMatchObject({ nexted: true }); });
    it("an UNBOUND account (no bound phone) is refused", async () => { mem.bound = null; expect(await run("s-1")).toEqual({ nexted: false, status: 403, code: "DEVICE_NOT_VERIFIED" }); });
    it("a MISSING session row is refused (the inherited R1 compatibility risk: a bound customer whose session has no row would be refused; hosted data decides how many)", async () => { mem.session = null; expect(await run("s-1")).toEqual({ nexted: false, status: 403, code: "DEVICE_NOT_VERIFIED" }); });
    it("a REVOKED session, a session on ANOTHER phone and another customer's session are refused", async () => {
      mem.session = { user_id: "u1", device_id: "dev-owner", is_active: false }; expect((await run("s-1")).nexted).toBe(false);
      mem.session = { user_id: "u1", device_id: "dev-other", is_active: true }; expect((await run("s-1")).nexted).toBe(false);
      mem.session = { user_id: "u2", device_id: "dev-owner", is_active: true }; expect((await run("s-1")).nexted).toBe(false);
    });
    it("a PENDING-REPLACEMENT session (a phone code was accepted, the phone was never bound, so there is no session row while the account has a bound phone) is refused", async () => { mem.session = null; mem.bound = { device_id: "dev-owner" }; expect((await run("s-pending")).nexted).toBe(false); });
    it("DATABASE / READ FAILURES fail closed: a failing session or device lookup never reaches the route and answers 503; no token never reaches it", async () => {
      mem.sessionError = true; expect(await run("s-1")).toEqual({ nexted: false, status: 503, code: undefined }); mem.sessionError = false; mem.boundError = true; expect(await run("s-1")).toEqual({ nexted: false, status: 503, code: undefined });
      mem.boundError = false; expect((await run(null)).nexted).toBe(false);
    });
  });
});

describe("3. what is NOT touched, and the app's order of calls", () => {
  it("support (the customer's way to contact Chiuba), notifications, referrals, profile and the onboarding, replacement, recovery and lost-number routes carry NO Stage A guard, so a pending-replacement customer keeps an understandable contact route", () => {
    for (const f of ["routes/support.ts", "routes/notifications.ts", "routes/referrals.ts", "routes/auth.ts", "routes/deviceReplacement.ts", "routes/lostNumber.ts", "routes/authPin.ts", "routes/consentRights.ts"]) expect(fs.readFileSync(path.join(SRC, f), "utf8")).not.toMatch(/requireBoundPhoneForReads/);
    const ticketRoutes = routesOf("routes/support.ts").filter(r => r.path === "/tickets"); expect(ticketRoutes.length).toBeGreaterThan(0); for (const r of ticketRoutes) expect(r1(r) || stageA(r)).toBe(false);
  });
  it("the app's PRE-BINDING screens (onboarding, the PIN screen, the unlock screen) and its root files never call a Stage A route", () => {
    const appRoot = path.join(__dirname, "../../../"); const pat = /\/wallet\/(balance|account-details|transactions|ledger|recent-recipients|recent-external-recipients|account-limits)|\/groups\/mine|\/utilities\/recent-numbers|\/utilities\/airtime\/schedule/;
    const files = ["src/screens/onboarding", "src/context", "src/navigation"].flatMap(d => { const dir = path.join(appRoot, d); const out: string[] = []; const walk = (x: string) => { if (!fs.existsSync(x)) return; for (const e of fs.readdirSync(x, { withFileTypes: true })) { const p = path.join(x, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) out.push(p); } }; walk(dir); return out; }).concat([path.join(appRoot, "App.tsx")]);
    expect(files.length).toBeGreaterThan(5); expect(files.filter(f => fs.existsSync(f) && pat.test(fs.readFileSync(f, "utf8")))).toEqual([]);
  });
  it("the hooks that DO call these routes are used only by screens inside the signed-in app (balance and limits hooks), never by an onboarding or recovery screen", () => {
    const appRoot = path.join(__dirname, "../../../src"); const used: string[] = [];
    const walk = (x: string) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const p = path.join(x, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name) && /useWalletBalance|useDailyTransferLimit/.test(fs.readFileSync(p, "utf8"))) used.push(p.replace(/\\/g, "/")); } };
    walk(path.join(appRoot, "screens")); walk(path.join(appRoot, "components"));
    expect(used.filter(f => /\/screens\/onboarding\//.test(f))).toEqual([]);
  });
  it("the staff dashboard does not call any Stage A route (it uses the admin routes)", () => {
    const root = path.join(__dirname, "../../../ops-dashboard"); if (!fs.existsSync(root)) return;
    const hits: string[] = []; const pat = /\/wallet\/(balance|account-details|transactions|ledger|recent-)|\/groups\/mine|recent-numbers|airtime\/schedule/;
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|js|jsx|html)$/.test(e.name) && pat.test(fs.readFileSync(p, "utf8"))) hits.push(p); } };
    walk(root); expect(hits).toEqual([]);
  });
});

describe("4. not shown by this file (stated, not claimed)", () => {
  it.todo("HOSTED: how many real bound-phone sessions have no session row (each would be refused when the switch is turned on)");
  it.todo("REAL DEVICE: Home, transfers, bills, group screens and statements on a bound phone with the switch on; a new unbound phone refused; a pending-replacement phone reaching the PIN screen and support");
  it.todo("R2 beyond Stage A: profile, support, referrals, notification contents, devices list, avatar and document routes");
});
