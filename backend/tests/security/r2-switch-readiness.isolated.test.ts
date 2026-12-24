import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fakeToken } from "../helpers/memDb";

// R2 SWITCH-ON READINESS (10 December 2026). One file that pins the exact state before either R2 read switch is ever turned on: the exact 25 guarded GET routes (19 Stage A + 6 Stage B/C/E) and nothing else; both
// switches OFF and independent; rollback (turning a switch back off) restores today's behaviour at once, for every kind of session; the bound/unbound/missing-row/revoked/other-phone/pending-replacement/database-failure
// matrix through BOTH guards; and the legitimate app call order (nothing before the phone is bound calls a guarded route, except the one best-effort name read). SIMULATED: it proves the code, NOT the hosted data.
// What it cannot show (and what must be answered before a switch is turned on) is in the last block and in docs/WS2_R2_HOSTED_READINESS_AND_D2_DESIGN.md.
const mem = vi.hoisted(() => ({ bound: null as null | { device_id: string }, boundError: false, session: null as null | { user_id: string; device_id: string | null; is_active: boolean }, sessionError: false, reads: 0 }));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { from: (t: string) => {
    const q: any = { select: () => q, eq: () => q, not: () => q, limit: () => q };
    q.maybeSingle = async () => { mem.reads++; return t === "devices" ? (mem.boundError ? { data: null, error: { message: "device lookup failed" } } : { data: mem.bound, error: null }) : (mem.sessionError ? { data: null, error: { message: "session lookup failed" } } : { data: mem.session, error: null }); };
    return q;
  } },
}));
import { requireBoundPhoneForReads } from "../../src/middleware/requireBoundPhoneForReads";
import { requireBoundPhoneForStageBReads } from "../../src/middleware/requireBoundPhoneForStageBReads";
import { requireBoundDevice } from "../../src/middleware/requireBoundDevice";
import { deviceReplacementPolicy } from "../../src/lib/deviceReplacementPolicy";

const SRC = path.join(__dirname, "../../src");
const APP = path.join(__dirname, "../../../src");
type Route = { file: string; method: string; path: string; chain: string };
function routesOf(file: string): Route[] {
  const text = fs.readFileSync(path.join(SRC, file), "utf8"); const out: Route[] = []; const re = /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"\s*,([\s\S]*?)async\s*\(/g; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ file: path.basename(file, ".ts"), method: m[1].toUpperCase(), path: m[2], chain: m[3].replace(/\s+/g, " ") });
  return out;
}
const ALL = ["wallet", "groups", "utilities", "auth", "notifications", "referrals"].flatMap(f => routesOf(`routes/${f}.ts`));
const A = (r: Route) => /\brequireBoundPhoneForReads\b/.test(r.chain);
const B = (r: Route) => /\brequireBoundPhoneForStageBReads\b/.test(r.chain);
const label = (r: Route) => `${r.file} ${r.method} ${r.path}`;

const STAGE_A_ROUTES = [
  "wallet GET /balance", "wallet GET /account-details", "wallet GET /transactions", "wallet GET /ledger", "wallet GET /recent-recipients", "wallet GET /recent-external-recipients", "wallet GET /account-limits",
  "groups GET /mine", "groups GET /:groupId", "groups GET /:groupId/schedule", "groups GET /:groupId/emergency-fund", "groups GET /:groupId/follow-ups", "groups GET /:groupId/members/:memberId/history",
  "groups GET /:groupId/my-reputation", "groups GET /:groupId/members/:memberId/reputation", "groups GET /:groupId/invitation-link", "groups GET /:groupId/join-requests",
  "utilities GET /recent-numbers", "utilities GET /airtime/schedule",
];
const STAGE_B_ROUTES = ["auth GET /me", "auth GET /devices", "notifications GET /", "notifications GET /unread-count", "notifications GET /:id/deep-link", "referrals GET /"];

describe("1. exact route coverage: 25 guarded GET routes, each behind exactly one switch, nothing else", () => {
  it("Stage A is exactly 19 routes and Stage B/C/E exactly 6, all GET", () => {
    expect(ALL.filter(A).map(label).sort()).toEqual([...STAGE_A_ROUTES].sort());
    expect(ALL.filter(B).map(label).sort()).toEqual([...STAGE_B_ROUTES].sort());
    expect(STAGE_A_ROUTES.length + STAGE_B_ROUTES.length).toBe(25); expect([...ALL.filter(A), ...ALL.filter(B)].every(r => r.method === "GET")).toBe(true);
  });
  it("no route carries both guards, no route carries a guard AND the plain R1 guard, and no guard is router-wide", () => {
    expect(ALL.filter(r => A(r) && B(r))).toEqual([]); expect(ALL.filter(r => (A(r) || B(r)) && /\brequireBoundDevice\b/.test(r.chain))).toEqual([]);
    for (const f of ["wallet", "groups", "utilities", "auth", "notifications", "referrals"]) expect(fs.readFileSync(path.join(SRC, `routes/${f}.ts`), "utf8")).not.toMatch(/router\.use\([^)]*(requireBoundPhoneForReads|requireBoundPhoneForStageBReads|requireBoundDevice)/);
  });
  it("every guarded route also keeps its authentication first: the guard is never the first or only check", () => {
    for (const r of ALL.filter(x => A(x) || B(x))) { const c = r.chain; const g = c.search(/requireBoundPhoneFor/); const authAt = c.indexOf("authMiddleware"); const routerAuth = /router\.use\(authMiddleware\)/.test(fs.readFileSync(path.join(SRC, `routes/${r.file}.ts`), "utf8")) || fs.readFileSync(path.join(SRC, "index.ts"), "utf8").includes(`app.use("/${r.file}", authMiddleware`); expect(authAt >= 0 ? authAt < g : routerAuth).toBe(true); }
  });
  it("the guards are used in no file outside the six route files and the middleware (no other route got one by accident)", () => {
    const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.ts$/.test(e.name) && /requireBoundPhoneFor(Reads|StageBReads)\b/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(SRC, p).replace(/\\/g, "/")); } }; walk(SRC);
    expect(hits.sort()).toEqual(["lib/deviceReplacementPolicy.ts", "middleware/requireBoundPhoneForReads.ts", "middleware/requireBoundPhoneForStageBReads.ts", "routes/auth.ts", "routes/groups.ts", "routes/notifications.ts", "routes/referrals.ts", "routes/utilities.ts", "routes/wallet.ts"].sort());
  });
  it("the switches are set only in the policy file, as false literals, and nowhere in the source assigns true", () => {
    const policy = fs.readFileSync(path.join(SRC, "lib/deviceReplacementPolicy.ts"), "utf8");
    expect(policy).toMatch(/requireBoundPhoneForStageAReads: false/); expect(policy).toMatch(/requireBoundPhoneForStageBReads: false/); expect(policy).not.toMatch(/(requireBoundPhoneForStage[AB]Reads|requirePinForReplacement|allowUnboundRecoveryRequests)\s*[:=]\s*true/);
    const walk = (d: string, out: string[] = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else if (/\.ts$/.test(e.name)) out.push(p); } return out; };
    for (const f of walk(SRC)) expect(fs.readFileSync(f, "utf8")).not.toMatch(/requireBoundPhoneForStage[AB]Reads\s*=\s*true/);
  });
});

describe("2. switch independence and ROLLBACK, through the real guards", () => {
  const run = async (guard: (req: any, res: any, next: any) => unknown, sid: string | null) => {
    let nexted = false; let status = 0; let code: string | undefined;
    const res: any = { status: (s: number) => { status = s; return res; }, json: (b: any) => { code = b?.code; return res; } };
    await guard({ userId: "u1", headers: { authorization: sid ? `Bearer ${fakeToken(sid)}` : undefined } }, res, () => { nexted = true; });
    return { nexted, status, code };
  };
  const SESSIONS: Record<string, () => void> = {
    "bound, active": () => { mem.bound = { device_id: "d-own" }; mem.session = { user_id: "u1", device_id: "d-own", is_active: true }; },
    "unbound account": () => { mem.bound = null; mem.session = { user_id: "u1", device_id: "d-own", is_active: true }; },
    "missing session row": () => { mem.bound = { device_id: "d-own" }; mem.session = null; },
    "revoked": () => { mem.bound = { device_id: "d-own" }; mem.session = { user_id: "u1", device_id: "d-own", is_active: false }; },
    "other phone": () => { mem.bound = { device_id: "d-own" }; mem.session = { user_id: "u1", device_id: "d-other", is_active: true }; },
    "pending replacement (code accepted, phone not bound, no row)": () => { mem.bound = { device_id: "d-own" }; mem.session = null; },
  };
  beforeEach(() => { mem.bound = null; mem.session = null; mem.boundError = false; mem.sessionError = false; mem.reads = 0; });
  afterEach(() => { deviceReplacementPolicy.requireBoundPhoneForStageAReads = false; deviceReplacementPolicy.requireBoundPhoneForStageBReads = false; });
  it("every switch is OFF in the product", () => { expect(deviceReplacementPolicy).toEqual({ requirePinForReplacement: false, allowUnboundRecoveryRequests: false, requireBoundPhoneForStageAReads: false, requireBoundPhoneForStageBReads: false }); });
  const guards: Array<[string, (r: any, s: any, n: any) => unknown, "requireBoundPhoneForStageAReads" | "requireBoundPhoneForStageBReads", "requireBoundPhoneForStageAReads" | "requireBoundPhoneForStageBReads"]> = [
    ["Stage A", requireBoundPhoneForReads, "requireBoundPhoneForStageAReads", "requireBoundPhoneForStageBReads"], ["Stage B/C/E", requireBoundPhoneForStageBReads, "requireBoundPhoneForStageBReads", "requireBoundPhoneForStageAReads"],
  ];
  for (const [name, guard, own, other] of guards) {
    describe(name, () => {
      for (const [kind, setup] of Object.entries(SESSIONS)) {
        it(`${kind}: OFF passes with no database read; ON ${kind === "bound, active" ? "passes" : "is refused 403"}; the OTHER stage's switch changes nothing; switching OFF again passes (rollback)`, async () => {
          setup(); const ok = kind === "bound, active";
          expect((await run(guard, "s1")).nexted).toBe(true); expect(mem.reads).toBe(0);
          deviceReplacementPolicy[other] = true; expect((await run(guard, "s1")).nexted).toBe(true); expect(mem.reads).toBe(0); deviceReplacementPolicy[other] = false;
          deviceReplacementPolicy[own] = true; const on = await run(guard, "s1"); expect(on.nexted).toBe(ok); if (!ok) expect(on).toEqual({ nexted: false, status: 403, code: "DEVICE_NOT_VERIFIED" });
          deviceReplacementPolicy[own] = false; const back = await run(guard, "s1"); expect(back.nexted).toBe(true);
        });
      }
      it("database failures (device or session lookup) fail CLOSED with 503 when ON, and cannot hurt anything when OFF; a request with no token is refused when ON", async () => {
        mem.bound = { device_id: "d-own" }; mem.session = { user_id: "u1", device_id: "d-own", is_active: true };
        mem.sessionError = true; expect((await run(guard, "s1")).nexted).toBe(true); deviceReplacementPolicy[own] = true; expect(await run(guard, "s1")).toEqual({ nexted: false, status: 503, code: undefined });
        mem.sessionError = false; mem.boundError = true; expect(await run(guard, "s1")).toEqual({ nexted: false, status: 503, code: undefined }); mem.boundError = false; expect((await run(guard, null)).nexted).toBe(false);
      });
      it("ON behaves EXACTLY like the plain bound-phone guard for the whole matrix (it is that guard, not a second one)", async () => {
        deviceReplacementPolicy[own] = true;
        for (const setup of Object.values(SESSIONS)) { setup(); expect(await run(guard, "s1")).toEqual(await run(requireBoundDevice as any, "s1")); }
      });
    });
  }
});

describe("3. legitimate app call order: nothing a customer needs BEFORE the phone is bound calls a guarded route", () => {
  const walk = (dir: string, out: string[] = []): string[] => { if (!fs.existsSync(dir)) return out; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(e.name)) out.push(p); } return out; };
  const GUARDED_PATTERNS = /\/wallet\/(balance|account-details|transactions|ledger|recent-recipients|recent-external-recipients|account-limits)|\/groups\/mine|\/utilities\/recent-numbers|\/utilities\/airtime\/schedule|"\/auth\/me"|\/auth\/devices|\/notifications\/unread-count|\/notifications\/\$\{|"\/notifications"|\/referrals"/;
  it("the only pre-unlock caller anywhere in the onboarding, PIN, recovery or navigation code is the unlock screen's best-effort name read, which sits in try/catch and falls back to the number", () => {
    const pre = ["screens/onboarding", "context", "navigation"].flatMap(d => walk(path.join(APP, d))).concat(path.join(APP, "..", "App.tsx")).filter(f => fs.existsSync(f) && GUARDED_PATTERNS.test(fs.readFileSync(f, "utf8"))).map(f => path.basename(f));
    expect(pre).toEqual(["LoginScreen.tsx"]);
    const src = fs.readFileSync(path.join(APP, "screens/onboarding/LoginScreen.tsx"), "utf8"); const at = src.indexOf('"/auth/me"'); expect(src.slice(at - 200, at + 500)).toMatch(/try \{[\s\S]*catch \{/);
  });
  it("support tickets (the customer's contact route) carry no R1, Stage A or Stage B guard, so a pending-replacement customer can still reach Chiuba", () => {
    for (const r of routesOf("routes/support.ts")) expect(A(r) || B(r) || /\brequireBoundDevice\b/.test(r.chain) && r.path === "/tickets").toBe(false);
  });
  it("the lost-number, replacement, recovery, PIN and public group-preview routes carry no read guard", () => {
    for (const f of ["lostNumber", "deviceReplacement", "authPin", "consentRights"]) if (fs.existsSync(path.join(SRC, `routes/${f}.ts`))) for (const r of routesOf(`routes/${f}.ts`)) expect(A(r) || B(r)).toBe(false);
    for (const p of ["/discover", "/:groupId/public-preview", "/invites/mine", "/contribution-fee", "/invite/:code/preview"]) { const r = ALL.find(x => x.file === "groups" && x.method === "GET" && x.path === p); expect(r && (A(r) || B(r))).toBeFalsy(); }
  });
});

describe("4. the hosted evidence this file cannot supply (stated, not claimed)", () => {
  it("the HOSTED READ-ONLY QUERY is prepared as text only (docs/WS2_R2_HOSTED_READINESS_AND_D2_DESIGN.md); it is not run here, and this test file never opens a database connection", () => {
    const self = fs.readFileSync(__filename, "utf8"); expect(self).not.toMatch(/createClient\(|new Pool\(|process\.env\.SUPABASE/);
  });
  it.todo("HOSTED: the count of bound devices whose owner has no active session row on that device (query A) and the activation function body actually deployed (query C)");
  it.todo("HOSTED: whether a session whose access token has no session_id claim can occur (activate_user_device writes a row only when it is given a session id)");
  it.todo("REAL DEVICES: Home, profile, notification inbox, tapped notification, referrals, transfers, bills and group screens on a bound phone with each switch on; a new unbound phone refused; a pending phone reaching the PIN screen and support");
});
