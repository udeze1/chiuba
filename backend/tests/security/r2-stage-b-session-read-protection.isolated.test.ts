import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fakeToken } from "../helpers/memDb";

// R2 STAGES B, C AND E (built 10 December 2026 behind its OWN switch, OFF in the product): the existing bound-phone guard on the profile read (GET /auth/me), the device list (GET /auth/devices), the notification list,
// unread count and deep-link reads, and the referral list. Proved here by SOURCE ANALYSIS of the real route files and the REAL guard against a SIMULATED database. NOT shown: hosted session-row coverage (a bound
// customer whose session has no row would be refused once the switch is on), real devices, and the R2 routes that stay unguarded (listed below with their reasons).
const mem = vi.hoisted(() => ({ bound: null as null | { device_id: string }, boundError: false, session: null as null | { user_id: string; device_id: string | null; is_active: boolean }, sessionError: false, reads: 0 }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { from: (t: string) => {
    const q: any = { select: () => q, eq: () => q, not: () => q, limit: () => q };
    q.maybeSingle = async () => { mem.reads++; return t === "devices" ? (mem.boundError ? { data: null, error: { message: "device lookup failed" } } : { data: mem.bound, error: null }) : (mem.sessionError ? { data: null, error: { message: "session lookup failed" } } : { data: mem.session, error: null }); };
    return q;
  } },
}));
import { requireBoundPhoneForStageBReads } from "../../src/middleware/requireBoundPhoneForStageBReads";
import { deviceReplacementPolicy } from "../../src/lib/deviceReplacementPolicy";

const SRC = path.join(__dirname, "../../src");
const APP = path.join(__dirname, "../../../src");
type Route = { method: string; path: string; chain: string };
function routesOf(file: string): Route[] {
  const text = fs.readFileSync(path.join(SRC, file), "utf8"); const out: Route[] = []; const re = /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"\s*,([\s\S]*?)async\s*\(/g; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ method: m[1].toUpperCase(), path: m[2], chain: m[3].replace(/\s+/g, " ") });
  return out;
}
const stageB = (r: Route) => /\brequireBoundPhoneForStageBReads\b/.test(r.chain);
const stageA = (r: Route) => /\brequireBoundPhoneForReads\b/.test(r.chain);
const plain = (r: Route) => /\brequireBoundDevice\b/.test(r.chain);
const auth = routesOf("routes/auth.ts"), notifications = routesOf("routes/notifications.ts"), referrals = routesOf("routes/referrals.ts");
const find = (rs: Route[], method: string, p: string) => { const r = rs.find(x => x.method === method && x.path === p); if (!r) throw new Error(`route not found: ${method} ${p}`); return r; };
const walk = (dir: string, out: string[] = []): string[] => { if (!fs.existsSync(dir)) return out; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (/\.(ts|tsx|js|jsx|html)$/.test(e.name)) out.push(p); } return out; };

describe("1. exactly the Stage B/C/E routes carry the guard (source analysis of the real route files)", () => {
  const SET: Array<[string, Route[], string]> = [["auth", auth, "/me"], ["auth", auth, "/devices"], ["notifications", notifications, "/"], ["notifications", notifications, "/unread-count"], ["notifications", notifications, "/:id/deep-link"], ["referrals", referrals, "/"]];
  it.each(SET)("%s GET %s is guarded", (_f, rs, p) => { expect(stageB(find(rs, "GET", p))).toBe(true); });
  it("NO OTHER route in these routers carries the guard: the guarded set is exactly the six routes above, and none is enforced router-wide", () => {
    const g = [...auth.filter(stageB).map(r => `auth ${r.method} ${r.path}`), ...notifications.filter(stageB).map(r => `notifications ${r.method} ${r.path}`), ...referrals.filter(stageB).map(r => `referrals ${r.method} ${r.path}`)].sort();
    expect(g).toEqual(SET.map(([f, , p]) => `${f} GET ${p}`).sort());
    for (const f of ["routes/auth.ts", "routes/notifications.ts", "routes/referrals.ts"]) expect(fs.readFileSync(path.join(SRC, f), "utf8")).not.toMatch(/router\.use\([^)]*requireBoundPhoneForStageBReads/);
  });
  it("Stage A and R1 are untouched: none of these routes carries Stage A's switchable guard, and every R1 route still carries the plain guard", () => {
    for (const r of [...auth, ...notifications, ...referrals]) expect(stageA(r)).toBe(false);
    expect(plain(find(auth, "GET", "/identity-documents"))).toBe(true); expect(plain(find(notifications, "POST", "/push-token"))).toBe(true); expect(plain(find(notifications, "DELETE", "/push-token"))).toBe(true);
  });
  it("RECORDED EXCEPTIONS, with the reason. WRITES or write-preparation (not reads): avatar upload URL and avatar set or remove, profile edit, identity-document upload URL and upload, mark-read, read-all, preference changes, referral invite. ONBOARDING and recovery support: onboarding status, device challenge, logout, email code steps. LOW sensitivity or created on first use: notification preferences read, own referral code (get-or-create, shared by design)", () => {
    const unguarded: Array<[Route[], string, string]> = [
      [auth, "GET", "/avatar-upload-url"], [auth, "PATCH", "/avatar"], [auth, "DELETE", "/avatar"], [auth, "PATCH", "/profile"], [auth, "GET", "/identity-document-upload-url"], [auth, "POST", "/identity-documents"],
      [auth, "GET", "/onboarding-status"], [auth, "GET", "/device/challenge"], [auth, "POST", "/logout"], [auth, "POST", "/verify-identity"], [auth, "POST", "/verify-liveness"],
      [notifications, "POST", "/:id/read"], [notifications, "POST", "/read-all"], [notifications, "GET", "/preferences"], [notifications, "PATCH", "/preferences"],
      [referrals, "GET", "/me"], [referrals, "POST", "/invite"],
    ];
    for (const [rs, m, p] of unguarded) expect(stageB(find(rs, m, p))).toBe(false);
  });
  it("support (the customer's contact route), consent and customer-rights, group previews, lost-number, the replacement and recovery routes and the PIN routes carry NO Stage B guard", () => {
    for (const f of ["routes/support.ts", "routes/consentRights.ts", "routes/lostNumber.ts", "routes/deviceReplacement.ts", "routes/authPin.ts", "routes/groups.ts", "routes/wallet.ts", "routes/utilities.ts", "routes/invitePublic.ts"]) expect(fs.readFileSync(path.join(SRC, f), "utf8")).not.toMatch(/requireBoundPhoneForStageBReads/);
  });
});

describe("2. the guard: a pass-through while its switch is OFF, the bound-phone guard when ON, independent of Stage A", () => {
  const run = async (sid: string | null) => {
    let nexted = false; let status = 0; let code: string | undefined;
    const res: any = { status: (s: number) => { status = s; return res; }, json: (b: any) => { code = b?.code; return res; } };
    const req: any = { userId: "u1", headers: { authorization: sid ? `Bearer ${fakeToken(sid)}` : undefined } };
    await requireBoundPhoneForStageBReads(req, res, () => { nexted = true; });
    return { nexted, status, code };
  };
  beforeEach(() => { mem.bound = { device_id: "dev-owner" }; mem.boundError = false; mem.session = { user_id: "u1", device_id: "dev-owner", is_active: true }; mem.sessionError = false; mem.reads = 0; });
  afterEach(() => { deviceReplacementPolicy.requireBoundPhoneForStageBReads = false; deviceReplacementPolicy.requireBoundPhoneForStageAReads = false; });
  it("every switch is OFF in the product", () => { expect(deviceReplacementPolicy).toEqual({ requirePinForReplacement: false, allowUnboundRecoveryRequests: false, requireBoundPhoneForStageAReads: false, requireBoundPhoneForStageBReads: false }); });
  it("OFF: every session passes untouched and the database is never read, even an unbound, row-less or revoked one", async () => {
    mem.bound = null; mem.session = null; expect((await run("s-new")).nexted).toBe(true); mem.session = { user_id: "u1", device_id: "x", is_active: false }; expect((await run("s-1")).nexted).toBe(true); expect(mem.reads).toBe(0);
  });
  it("the two switches are INDEPENDENT: Stage A on does not turn Stage B on, and the reverse", async () => {
    mem.session = null; deviceReplacementPolicy.requireBoundPhoneForStageAReads = true; expect((await run("s-new")).nexted).toBe(true);
    deviceReplacementPolicy.requireBoundPhoneForStageAReads = false; deviceReplacementPolicy.requireBoundPhoneForStageBReads = true; expect((await run("s-new")).nexted).toBe(false);
  });
  describe("ON", () => {
    beforeEach(() => { deviceReplacementPolicy.requireBoundPhoneForStageBReads = true; });
    it("a NORMAL RETURNING customer (session on the bound phone) passes", async () => { expect(await run("s-1")).toMatchObject({ nexted: true }); });
    it("NORMAL LOGIN: the unlock screen's best-effort profile read from a bound phone passes (the session already has its row)", async () => { expect((await run("s-login")).nexted).toBe(true); });
    it("an unbound account, a missing session row (the inherited compatibility risk), a revoked session, another phone, another customer and a PENDING-REPLACEMENT session are all refused", async () => {
      mem.bound = null; expect(await run("s-1")).toEqual({ nexted: false, status: 403, code: "DEVICE_NOT_VERIFIED" }); mem.bound = { device_id: "dev-owner" };
      mem.session = null; expect((await run("s-pending")).nexted).toBe(false);
      mem.session = { user_id: "u1", device_id: "dev-owner", is_active: false }; expect((await run("s-1")).nexted).toBe(false);
      mem.session = { user_id: "u1", device_id: "dev-other", is_active: true }; expect((await run("s-1")).nexted).toBe(false);
      mem.session = { user_id: "u2", device_id: "dev-owner", is_active: true }; expect((await run("s-1")).nexted).toBe(false);
    });
    it("DEPENDENCY FAILURES fail closed: a failing session or device lookup answers 503 and never reaches the route; no token never reaches it", async () => {
      mem.sessionError = true; expect(await run("s-1")).toEqual({ nexted: false, status: 503, code: undefined }); mem.sessionError = false; mem.boundError = true; expect(await run("s-1")).toEqual({ nexted: false, status: 503, code: undefined });
      mem.boundError = false; expect((await run(null)).nexted).toBe(false);
    });
  });
});

describe("3. the app's order of calls: nothing the guard refuses can trap or break a legitimate flow", () => {
  it("the unlock screen's profile read (GET /auth/me) is BEST EFFORT: it runs only when no name is cached, sits inside try/catch, never blocks the PIN pad, and falls back to showing the number alone", () => {
    const src = fs.readFileSync(path.join(APP, "screens/onboarding/LoginScreen.tsx"), "utf8"); const at = src.indexOf('apiRequest<{ profile?: { fullName?: string | null } }>("/auth/me")');
    expect(at).toBeGreaterThan(0); const around = src.slice(Math.max(0, at - 200), at + 600);
    expect(around).toMatch(/try \{/); expect(around).toMatch(/catch \{/); expect(around).toMatch(/simply shows the number alone/); expect(src.slice(0, at)).toMatch(/const cached = await getDisplayName\(\)/);
  });
  it("NO other onboarding, PIN, replacement or recovery screen calls a guarded route (the only onboarding-folder caller is that unlock-screen read)", () => {
    const pat = /"\/auth\/me"|\/auth\/devices|\/notifications(\?|\/unread-count|\/\$\{|`\/notifications\/\$\{|"\/notifications")|\/referrals(?!\/me)/;
    const hits = walk(path.join(APP, "screens/onboarding")).filter(f => pat.test(fs.readFileSync(f, "utf8"))).map(f => path.basename(f));
    expect(hits).toEqual(["LoginScreen.tsx"]);
    for (const f of ["App.tsx"]) expect(pat.test(fs.readFileSync(path.join(APP, "..", f), "utf8"))).toBe(false);
    expect(walk(path.join(APP, "context")).filter(f => pat.test(fs.readFileSync(f, "utf8")))).toEqual([]);
  });
  it("the profile hook is used only by screens inside the signed-in app, never by an onboarding screen", () => {
    const users = walk(path.join(APP, "screens")).concat(walk(path.join(APP, "components"))).filter(f => /useProfile\(/.test(fs.readFileSync(f, "utf8"))).map(f => f.replace(/\\/g, "/"));
    expect(users.length).toBeGreaterThan(3); expect(users.filter(f => /\/screens\/onboarding\//.test(f))).toEqual([]);
  });
  it("a tapped notification is followed only when the app is unlocked, and a definite refusal (4xx) DROPS it instead of retrying: a guarded deep-link read can never loop", () => {
    const src = fs.readFileSync(path.join(APP, "lib/pushNavigation.ts"), "utf8");
    expect(src).toMatch(/!isUnlocked\(ref\)/); expect(src).toMatch(/definite = err instanceof ApiError && err\.status >= 400 && err\.status < 500/); expect(src).toMatch(/if \(definite \|\| flushAttempts >= MAX_FLUSH_ATTEMPTS\)/);
  });
  it("the notification and referral reads are called only from signed-in screens (Home, the inbox, the profile, the referral screen)", () => {
    const pat = /\/notifications\/unread-count|\/notifications\/\$\{|"\/notifications"|`\/notifications|\/referrals"/;
    const hits = walk(APP).filter(f => /\.(ts|tsx)$/.test(f) && pat.test(fs.readFileSync(f, "utf8"))).map(f => path.basename(f)).sort();
    expect(hits.filter(h => /^(Login|EnterPin|CreatePin|Verify|Liveness|Welcome|GetStarted)/.test(h))).toEqual([]);
  });
  it("the device list has no app caller at all (so guarding it breaks no screen), and the staff dashboard calls none of the guarded routes", () => {
    expect(walk(APP).filter(f => /\.(ts|tsx)$/.test(f) && /["'`]\/auth\/devices["'`?]/.test(fs.readFileSync(f, "utf8")))).toEqual([]);
    const root = path.join(__dirname, "../../../ops-dashboard");
    expect(walk(root).filter(f => /["'`]\/auth\/me["'`]|\/notifications\/(unread-count|\$\{)|\/referrals/.test(fs.readFileSync(f, "utf8")))).toEqual([]);
  });
  it("a pending-replacement customer keeps the PIN screen, the lost-number route and the support route: none of them carries any Stage A or B guard", () => {
    const pin = fs.readFileSync(path.join(APP, "screens/onboarding/EnterPinScreen.tsx"), "utf8"); expect(pin).not.toMatch(/"\/auth\/me"|\/notifications|\/referrals|\/wallet\//);
    for (const r of routesOf("routes/support.ts").filter(x => x.path === "/tickets")) expect(stageB(r) || stageA(r) || plain(r)).toBe(false);
  });
});

describe("4. not shown by this file (stated, not claimed)", () => {
  it.todo("HOSTED: how many real bound-phone sessions have no session row (each would be refused when a switch is turned on)");
  it.todo("REAL DEVICE: Home, the profile screens, the notification inbox and a tapped notification, and the referral screen on a bound phone with the switch on; the unlock screen on a pending-replacement phone (name falls back to the number)");
  it.todo("R2 still open: avatar and document writes, profile edit, notification preferences, mark-read, referral invite and own code, airtime-schedule cancel, consent withdrawal, group writes");
});
