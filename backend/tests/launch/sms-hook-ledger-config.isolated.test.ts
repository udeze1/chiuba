import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { hookLedgerIssues } from "../../src/lib/env";
import { handleSendSmsHook, defaultHookLedger, _resetHookDedupeForTests } from "../../src/lib/supabaseSmsHook";
import { probeSharedLedger, classifyLedgerError, postgresHookLedger, unconfiguredHookLedger } from "../../src/lib/smsHookLedger";

// Evidence class: SIMULATED. Review findings 1 and 2 (16 Dec 2026). Synthetic values only; the database is a fake rpc; no network, no SMS, no secret.

describe("finding 1: CI runs Node 22 and nothing else in the workflow changed", () => {
  const root = path.join(__dirname, "../../..");
  const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8").replace(/\r\n/g, "\n");
  it("both setup-node steps use Node 22 and none uses Node 20", () => { expect(ci.match(/node-version: 22/g)).toHaveLength(2); expect(ci).not.toMatch(/node-version: 20/); });
  it("backend engines and the Render proposal agree (Node 22 or newer)", () => {
    expect(JSON.parse(fs.readFileSync(path.join(root, "backend/package.json"), "utf8")).engines.node).toBe(">=22");
    expect(fs.readFileSync(path.join(root, "backend/deploy/render.yaml.proposal"), "utf8")).toMatch(/key: NODE_VERSION\s*\n\s*value: "22"/);
  });
  it("against the version before the change (commit 93c1ad8), ONLY those two lines differ (skipped when that commit is not in the checkout)", () => {
    const r = spawnSync("git", ["show", "93c1ad8:.github/workflows/ci.yml"], { cwd: root, encoding: "utf8" }); if (r.status !== 0) return;    // no history in this checkout: the count test above still applies
    const a = r.stdout.replace(/\r\n/g, "\n").split("\n"), b = ci.split("\n"); expect(b.length).toBe(a.length);
    const diff = a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y); expect(diff).toHaveLength(2); for (const [x, y] of diff) { expect(x).toContain("node-version: 20"); expect(y).toContain("node-version: 22"); expect(x.replace("20", "22")).toBe(y); }
  });
});

describe("finding 2: configuration rules (pure)", () => {
  const live = { SMS_MOCK_MODE: "false" }; const mock = {};
  it("live delivery with HOOK_LEDGER unset, empty or mistyped is FATAL, with a secret-free actionable message", () => {
    for (const v of [undefined, "", "Postgres", "pg", "POSTGRES", "postgres ", "mem", "true"]) {
      const r = hookLedgerIssues({ ...live, ...(v === undefined ? {} : { HOOK_LEDGER: v }) }, false); expect(r.fatal).toHaveLength(1);
      expect(r.fatal[0]).toMatch(/HOOK_LEDGER must be set explicitly/); expect(r.fatal[0]).toMatch(/20261216100000/); expect(r.fatal[0]).toMatch(/"memory"/); if (v) expect(r.fatal[0]).not.toContain(`"${v}"`);
    }
  });
  it("live delivery with an explicit choice is accepted: postgres cleanly, memory with a warning outside production", () => {
    expect(hookLedgerIssues({ ...live, HOOK_LEDGER: "postgres" }, false)).toEqual({ fatal: [], warnings: [] });
    const m = hookLedgerIssues({ ...live, HOOK_LEDGER: "memory" }, false); expect(m.fatal).toEqual([]); expect(m.warnings[0]).toMatch(/this one process only/);
  });
  it("memory in PRODUCTION is ALWAYS fatal, whatever HOOK_LEDGER_SINGLE_INSTANCE says; postgres in production is fine", () => {
    for (const single of [undefined, "", "true", "TRUE", "yes", "1", "false"]) { const r = hookLedgerIssues({ ...live, HOOK_LEDGER: "memory", ...(single === undefined ? {} : { HOOK_LEDGER_SINGLE_INSTANCE: single }) }, true); expect(r.fatal).toHaveLength(1); expect(r.fatal[0]).toMatch(/not allowed for live SMS in production/); expect(r.fatal[0]).toMatch(/no other setting/); }
    expect(hookLedgerIssues({ ...live, HOOK_LEDGER: "postgres" }, true).fatal).toEqual([]);
    expect(hookLedgerIssues({ ...live, HOOK_LEDGER: "postgres", HOOK_LEDGER_SINGLE_INSTANCE: "true" }, true).warnings.join(" ")).toMatch(/authorises nothing/);
  });
  it("production with HOOK_LEDGER unset or mistyped is fatal and says it must be postgres", () => {
    for (const v of [undefined, "", "Postgres", "pg"]) { const r = hookLedgerIssues({ ...live, ...(v === undefined ? {} : { HOOK_LEDGER: v }) }, true); expect(r.fatal).toHaveLength(1); expect(r.fatal[0]).toMatch(/in production it must be postgres/); expect(r.fatal[0]).not.toMatch(/or "memory"/); }
  });
  it("MOCK mode (the default) is never fatal, whatever HOOK_LEDGER says; a typo or postgres is only a warning", () => {
    for (const v of [undefined, "", "postgres", "memory", "typo"]) for (const prod of [false, true]) expect(hookLedgerIssues({ ...mock, ...(v === undefined ? {} : { HOOK_LEDGER: v }) }, prod).fatal).toEqual([]);
    expect(hookLedgerIssues({ HOOK_LEDGER: "typo" }, false).warnings[0]).toMatch(/unrecognised value \(4 characters\)/); expect(hookLedgerIssues({ HOOK_LEDGER: "postgres" }, false).warnings[0]).toMatch(/ignored while SMS_MOCK_MODE/);
    expect(hookLedgerIssues({ SMS_MOCK_MODE: "False", HOOK_LEDGER: "postgres" }, false).fatal).toEqual([]);                  // anything but the exact word "false" is mock
  });
});

describe("finding 2: validateEnv enforces them at boot", () => {
  const keep = { ...process.env };
  const base = { NODE_ENV: "development", SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "dummy-not-a-key", CHIUBA_ORG_ID: "123e4567-e89b-12d3-a456-426614174000" };
  const liveEnv = { SMS_MOCK_MODE: "false", TERMII_API_KEY: "dummy", TERMII_BASE_URL: "http://127.0.0.1:9", TERMII_SENDER_ID: "TESTSENDER", SUPABASE_SEND_SMS_HOOK_SECRET: "v1,whsec_" + Buffer.from("dummy").toString("base64"), SMS_OTP_EXPIRY_MINUTES: "10" };
  let errors: string[], warns: string[];
  const run = async (e: Record<string, string>) => {
    vi.resetModules(); for (const k of Object.keys(process.env)) if (/^(SMS_|HOOK_|TERMII_|SUPABASE_|NODE_ENV|APP_ENV|CHIUBA_|OTP_|VFD_|AUTH_EMAIL|EMAIL_|AI_|PUSH_|WHATSAPP_)/.test(k)) delete process.env[k]; Object.assign(process.env, base, e);
    const exit = vi.spyOn(process, "exit").mockImplementation(((c?: number) => { throw new Error("EXIT " + c); }) as never); const m = await import("../../src/lib/env"); let out = "ok";
    try { m.validateEnv(); } catch (x) { out = (x as Error).message; } exit.mockRestore(); return out;
  };
  beforeEach(() => { errors = []; warns = []; vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { errors.push(a.join(" ")); }); vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => { warns.push(a.join(" ")); }); });
  afterEach(() => { vi.restoreAllMocks(); for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); });
  it("mock mode boots exactly as before: no HOOK_LEDGER, nothing fatal, no ledger message", async () => { expect(await run({})).toBe("ok"); expect(errors.join("\n")).not.toMatch(/duplicate protection/); expect(warns.join("\n")).not.toMatch(/HOOK_LEDGER/); });
  it("mock mode with HOOK_LEDGER=postgres boots, with a warning that it is ignored", async () => { expect(await run({ HOOK_LEDGER: "postgres" })).toBe("ok"); expect(warns.join("\n")).toMatch(/ignored while SMS_MOCK_MODE/); });
  it("live SMS without HOOK_LEDGER REFUSES to boot (exit 1) and names the fix", async () => { expect(await run(liveEnv)).toBe("EXIT 1"); const e = errors.join("\n"); expect(e).toMatch(/SMS hook duplicate protection is not configured safely/); expect(e).toMatch(/HOOK_LEDGER must be set explicitly/); expect(e).not.toContain("dummy"); });
  it("live SMS with a mistyped HOOK_LEDGER refuses to boot; with postgres or memory (development) it boots", async () => {
    expect(await run({ ...liveEnv, HOOK_LEDGER: "Postgres" })).toBe("EXIT 1"); expect(await run({ ...liveEnv, HOOK_LEDGER: "postgres" })).toBe("ok"); expect(await run({ ...liveEnv, HOOK_LEDGER: "memory" })).toBe("ok"); expect(warns.join("\n")).toMatch(/this one process only/);
  });
});

describe("finding 2: runtime ledger selection fails closed", () => {
  const KEY = Buffer.from("dummy-test-secret-not-real-0123456789"), SECRET = "v1,whsec_" + KEY.toString("base64"), NOW = 1_800_000_000;
  const body = JSON.stringify({ user: { phone: "2348012345678" }, sms: { otp: "123456" } });
  const hdr = (id: string) => ({ "webhook-id": id, "webhook-timestamp": String(NOW), "webhook-signature": "v1," + crypto.createHmac("sha256", KEY).update(`${id}.${NOW}.${body}`).digest("base64") });
  const env = (x: Record<string, string> = {}) => ({ SUPABASE_SEND_SMS_HOOK_SECRET: SECRET, SMS_MOCK_MODE: "false", SMS_OTP_EXPIRY_MINUTES: "10", NODE_ENV: "development", ...x }) as NodeJS.ProcessEnv;
  let sent: number; let logs: string[]; let savedVitest: string | undefined;
  beforeEach(() => { _resetHookDedupeForTests(); sent = 0; logs = []; savedVitest = process.env.VITEST; delete process.env.VITEST; vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); }); vi.spyOn(console, "log").mockImplementation(() => undefined); });
  afterEach(() => { if (savedVitest !== undefined) process.env.VITEST = savedVitest; vi.restoreAllMocks(); });
  const send = async () => { sent++; return { success: true, providerReference: "R", status: "sent" as const, failedReason: null, outcome: "accepted" as const }; };
  it("live with HOOK_LEDGER unset or mistyped: 503, NOTHING sent, a diagnostic that names the cause and no secret", async () => {
    for (const v of [undefined, "Postgres", "mem"]) { const r = await handleSendSmsHook(Buffer.from(body), hdr("cfg-" + String(v)), { env: env(v === undefined ? {} : { HOOK_LEDGER: v }), now: NOW, send }); expect(r.status).toBe(503); }
    expect(sent).toBe(0); expect(logs.join("\n")).toMatch(/reason=not_configured/); expect(logs.join("\n")).toMatch(/HOOK_LEDGER is not a value allowed here/); expect(logs.join("\n")).not.toContain(SECRET);
  });
  it("live with HOOK_LEDGER=memory sends (one process); the selection is explicit", async () => { const r = await handleSendSmsHook(Buffer.from(body), hdr("mem-1"), { env: env({ HOOK_LEDGER: "memory" }), now: NOW, send }); expect(r.status).toBe(200); expect(sent).toBe(1); });
  it("mock mode is unchanged: any HOOK_LEDGER value (or none) uses the per-process ledger, sends nothing to a provider here and answers 200", async () => {
    for (const v of [undefined, "", "postgres", "typo"]) { const r = await handleSendSmsHook(Buffer.from(body), hdr("mock-" + String(v)), { env: env({ SMS_MOCK_MODE: "true", ...(v === undefined ? {} : { HOOK_LEDGER: v }) }), now: NOW, send }); expect(r.status).toBe(200); }
    expect(defaultHookLedger(env({ SMS_MOCK_MODE: "true", HOOK_LEDGER: "postgres" }))).toBe(defaultHookLedger(env({ SMS_MOCK_MODE: "true" }))); expect(defaultHookLedger(env({ HOOK_LEDGER: "postgres" }))).not.toBe(unconfiguredHookLedger);
  });
  it("a missing migration at request time is reported with its reason and fails closed", async () => {
    const missing = postgresHookLedger(async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.sms_hook_begin" } }));
    const r = await handleSendSmsHook(Buffer.from(body), hdr("mig-1"), { env: env({ HOOK_LEDGER: "postgres" }), now: NOW, send, ledger: missing }); expect(r.status).toBe(503); expect(sent).toBe(0);
    expect(logs.join("\n")).toMatch(/reason=missing_function/); expect(logs.join("\n")).toMatch(/20261216100000/);
  });
  it("error classification uses fixed words only", () => {
    expect(classifyLedgerError({ code: "PGRST202", message: "x" })).toBe("missing_function"); expect(classifyLedgerError({ code: "42883", message: "x" })).toBe("missing_function"); expect(classifyLedgerError({ message: "function public.x does not exist" })).toBe("missing_function");
    expect(classifyLedgerError({ code: "42501", message: "x" })).toBe("permission"); expect(classifyLedgerError({ message: "permission denied for function" })).toBe("permission"); expect(classifyLedgerError("timeout")).toBe("timeout"); expect(classifyLedgerError({ code: "XX000" })).toBe("error"); expect(classifyLedgerError(null)).toBe("error");
  });
});

describe("finding 2: the boot check for the shared ledger (fake rpc; no database)", () => {
  const rpcOf = (r: { data?: unknown; error?: unknown } | Error) => { const calls: Array<{ fn: string; args: Record<string, unknown> }> = []; return { calls, rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); if (r instanceof Error) throw r; return { data: r.data ?? null, error: r.error ?? null }; } }; };
  it("the functions are present (a no-row UPDATE answers false): ok, and it called ONLY mark_sending for a sentinel owner", async () => {
    const f = rpcOf({ data: false }); expect(await probeSharedLedger(f.rpc)).toEqual({ ok: true }); expect(f.calls).toHaveLength(1); expect(f.calls[0].fn).toBe("sms_hook_mark_sending"); expect(f.calls[0].args.p_owner).toBe("boot-probe"); expect(String(f.calls[0].args.p_id_hash)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("a missing function or a refused permission is FATAL, with a hint that names the migration and no message text", async () => {
    const m = await probeSharedLedger(rpcOf({ error: { code: "PGRST202", message: "Could not find the function secret-looking-text" } }).rpc); expect(m).toMatchObject({ ok: false, fatal: true, reason: "missing_function" }); expect((m as any).hint).toMatch(/20261216100000/); expect(JSON.stringify(m)).not.toContain("secret-looking-text");
    expect(await probeSharedLedger(rpcOf({ error: { code: "42501", message: "permission denied" } }).rpc)).toMatchObject({ ok: false, fatal: true, reason: "permission" });
  });
  it("a timeout, a thrown error or an unexpected answer is NOT fatal (a briefly unreachable database must not crash-loop the service)", async () => {
    expect(await probeSharedLedger(rpcOf(new Error("down")).rpc)).toMatchObject({ ok: false, fatal: false, reason: "error" });
    expect(await probeSharedLedger(rpcOf({ data: "banana" }).rpc)).toMatchObject({ ok: false, fatal: false });
    expect(await probeSharedLedger(rpcOf({ error: { code: "XX000", message: "boom" } }).rpc)).toMatchObject({ ok: false, fatal: false, reason: "error" });
    expect(await probeSharedLedger(() => new Promise(() => undefined), 80)).toMatchObject({ ok: false, fatal: false, reason: "timeout" });
  });
  it("the boot check runs only for live SMS with HOOK_LEDGER=postgres (source guard), and only that function is probed", () => {
    const idx = fs.readFileSync(path.join(__dirname, "../../src/index.ts"), "utf8"); expect(idx).toContain('process.env.SMS_MOCK_MODE === "false" && process.env.HOOK_LEDGER === "postgres"'); expect(idx).toContain("probeSharedLedger");
    const led = fs.readFileSync(path.join(__dirname, "../../src/lib/smsHookLedger.ts"), "utf8"); const probe = led.slice(led.indexOf("export async function probeSharedLedger"), led.indexOf("/** Shared ledger over the PROPOSED")); expect(probe).toContain('"sms_hook_mark_sending"'); expect(probe).not.toMatch(/sms_hook_begin|sms_hook_finish/);
  });
});

describe("final policy: live PRODUCTION SMS needs the shared ledger and nothing falls back to memory", () => {
  const KEY = Buffer.from("dummy-test-secret-not-real-0123456789"), SECRET = "v1,whsec_" + KEY.toString("base64"), NOW = 1_800_000_000;
  const body = JSON.stringify({ user: { phone: "2348012345678" }, sms: { otp: "123456" } });
  const hdr = (id: string) => ({ "webhook-id": id, "webhook-timestamp": String(NOW), "webhook-signature": "v1," + crypto.createHmac("sha256", KEY).update(`${id}.${NOW}.${body}`).digest("base64") });
  const env = (x: Record<string, string> = {}) => ({ SUPABASE_SEND_SMS_HOOK_SECRET: SECRET, SMS_MOCK_MODE: "false", SMS_OTP_EXPIRY_MINUTES: "10", NODE_ENV: "production", ...x }) as NodeJS.ProcessEnv;
  let sent: number; let logs: string[]; let savedVitest: string | undefined;
  const send = async () => { sent++; return { success: true, providerReference: "R", status: "sent" as const, failedReason: null, outcome: "accepted" as const }; };
  beforeEach(() => { _resetHookDedupeForTests(); sent = 0; logs = []; savedVitest = process.env.VITEST; delete process.env.VITEST; vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); }); vi.spyOn(console, "log").mockImplementation(() => undefined); });
  afterEach(() => { if (savedVitest !== undefined) process.env.VITEST = savedVitest; vi.restoreAllMocks(); vi.resetModules(); vi.doUnmock("../../src/lib/supabase"); });

  it("1. production live SMS with HOOK_LEDGER=memory is rejected even with HOOK_LEDGER_SINGLE_INSTANCE=true: boot refuses, and the hook sends nothing (503)", async () => {
    expect(hookLedgerIssues({ SMS_MOCK_MODE: "false", HOOK_LEDGER: "memory", HOOK_LEDGER_SINGLE_INSTANCE: "true" }, true).fatal).toHaveLength(1);
    for (const e of [{ NODE_ENV: "production" }, { NODE_ENV: "development", APP_ENV: "production" }, { NODE_ENV: " Production " }]) {
      const r = await handleSendSmsHook(Buffer.from(body), hdr("p1-" + JSON.stringify(e)), { env: env({ HOOK_LEDGER: "memory", HOOK_LEDGER_SINGLE_INSTANCE: "true", ...e }), now: NOW, send }); expect(r.status).toBe(503);
    }
    expect(sent).toBe(0); expect(logs.join("\n")).toMatch(/reason=not_configured/);
  });
  it("2. production live SMS with no ledger configuration (unset, empty, mistyped) fails closed: nothing claimed, nothing sent", async () => {
    for (const v of [undefined, "", "Postgres", "pg", "true"]) { const r = await handleSendSmsHook(Buffer.from(body), hdr("p2-" + String(v)), { env: env(v === undefined ? {} : { HOOK_LEDGER: v }), now: NOW, send }); expect(r.status).toBe(503); }
    expect(sent).toBe(0); expect(defaultHookLedger(env())).toBe(unconfiguredHookLedger); expect(defaultHookLedger(env({ HOOK_LEDGER: "memory" }))).toBe(unconfiguredHookLedger);
  });
  it("3. HOOK_LEDGER=postgres with the required functions unavailable cannot send, through the DEFAULT selection path as well", async () => {
    for (const error of [{ code: "PGRST202", message: "Could not find the function" }, { code: "42501", message: "permission denied" }, { code: "XX000", message: "boom" }]) {
      vi.resetModules(); const calls: string[] = []; vi.doMock("../../src/lib/supabase", () => ({ supabase: { rpc: async (fn: string) => { calls.push(fn); return { data: null, error }; } } }));
      const hook = await import("../../src/lib/supabaseSmsHook"); const r = await hook.handleSendSmsHook(Buffer.from(body), hdr("p3-" + error.code), { env: env({ HOOK_LEDGER: "postgres" }), now: NOW, send });
      expect(r.status).toBe(503); expect(calls).toEqual(["sms_hook_begin"]);           // it asked the shared ledger, was refused, and stopped: no mark, no provider call
    }
    expect(sent).toBe(0);
  });
  it("3b. an unreachable shared ledger (the call throws or never answers) cannot send and is never replaced by memory", async () => {
    vi.resetModules(); vi.doMock("../../src/lib/supabase", () => ({ supabase: { rpc: async () => { throw new Error("network down"); } } }));
    const hook = await import("../../src/lib/supabaseSmsHook"); const r1 = await hook.handleSendSmsHook(Buffer.from(body), hdr("p3b-1"), { env: env({ HOOK_LEDGER: "postgres" }), now: NOW, send }); const r2 = await hook.handleSendSmsHook(Buffer.from(body), hdr("p3b-1"), { env: env({ HOOK_LEDGER: "postgres" }), now: NOW, send });
    expect([r1.status, r2.status]).toEqual([503, 503]); expect(sent).toBe(0); expect(logs.join("\n")).toMatch(/reason=error/);
  });
  it("4. mock mode stays fully functional with NO database: any access to the database module would throw, and it answers 200 without a provider call", async () => {
    vi.resetModules(); vi.doMock("../../src/lib/supabase", () => ({ supabase: new Proxy({}, { get: () => { throw new Error("the database was touched in mock mode"); } }) }));
    const hook = await import("../../src/lib/supabaseSmsHook");
    for (const v of [undefined, "", "postgres", "memory", "typo"]) for (const prod of ["development", "staging"]) { const r = await hook.handleSendSmsHook(Buffer.from(body), hdr("p4-" + String(v) + prod), { env: env({ SMS_MOCK_MODE: "true", NODE_ENV: "development", APP_ENV: prod, ...(v === undefined ? {} : { HOOK_LEDGER: v }) }), now: NOW, send }); expect(r.status).toBe(200); }
    expect(sent).toBe(5 * 2);        // the injected stand-in provider (the real adapter is mocked separately); no ledger or database module access happened
  });
  it("5. local development stays usable with an explicitly selected memory ledger (not production)", async () => {
    for (const e of [{ NODE_ENV: "development" }, { NODE_ENV: "development", APP_ENV: "development" }, { NODE_ENV: "development", APP_ENV: "staging" }]) { const r = await handleSendSmsHook(Buffer.from(body), hdr("p5-" + JSON.stringify(e)), { env: env({ HOOK_LEDGER: "memory", ...e }), now: NOW, send }); expect(r.status).toBe(200); }
    expect(sent).toBe(3); expect(hookLedgerIssues({ SMS_MOCK_MODE: "false", HOOK_LEDGER: "memory" }, false).fatal).toEqual([]);
  });
  it("6. no failure path silently falls back to memory: the shared ledger code never references the per-process ledger, and a failed shared call leaves no per-process state", async () => {
    const led = fs.readFileSync(path.join(__dirname, "../../src/lib/smsHookLedger.ts"), "utf8"); const shared = led.slice(led.indexOf("export function postgresHookLedger")); expect(shared).not.toMatch(/MemoryHookLedger|memoryLedger|new Map/);
    const hook = fs.readFileSync(path.join(__dirname, "../../src/lib/supabaseSmsHook.ts"), "utf8"); const sel = hook.slice(hook.indexOf("export function defaultHookLedger"), hook.indexOf("const LEDGER_HINTS")).replace(/\r\n/g, "\n"); expect(sel).toContain('env.HOOK_LEDGER === "postgres") return postgresHookLedger()'); expect(sel).toContain("!isProductionEnvironment(env)"); expect(sel.trim().endsWith("return unconfiguredHookLedger;\n}")).toBe(true);
    const failing = postgresHookLedger(async () => { throw new Error("down"); }); await handleSendSmsHook(Buffer.from(body), hdr("p6"), { env: env({ HOOK_LEDGER: "postgres" }), now: NOW, send, ledger: failing });
    // the same id, on an explicit memory ledger outside production, is a FIRST attempt (nothing was recorded in memory by the failed shared call)
    const r = await handleSendSmsHook(Buffer.from(body), hdr("p6"), { env: env({ HOOK_LEDGER: "memory", NODE_ENV: "development" }), now: NOW, send }); expect(r.status).toBe(200); expect(sent).toBe(1);
  });
  it("no provider call can precede shared-ledger ownership and the SENDING mark (production, postgres): the order of calls is claim, mark, provider, outcome", async () => {
    const order: string[] = []; const rows = new Map<string, string>();
    const ledger = postgresHookLedger(async (fn) => { order.push(fn); if (fn === "sms_hook_begin") { rows.set("x", "CLAIMED"); return { data: "owned", error: null }; } if (fn === "sms_hook_mark_sending") return { data: true, error: null }; return { data: true, error: null }; });
    const r = await handleSendSmsHook(Buffer.from(body), hdr("p7"), { env: env({ HOOK_LEDGER: "postgres" }), now: NOW, ledger, send: async () => { order.push("PROVIDER"); return send(); } });
    expect(r.status).toBe(200); expect(order).toEqual(["sms_hook_begin", "sms_hook_mark_sending", "PROVIDER", "sms_hook_finish"]);
    order.length = 0; const refusedMark = postgresHookLedger(async (fn) => { order.push(fn); return fn === "sms_hook_begin" ? { data: "owned", error: null } : { data: false, error: null }; });
    const r2 = await handleSendSmsHook(Buffer.from(body), hdr("p7b"), { env: env({ HOOK_LEDGER: "postgres" }), now: NOW, ledger: refusedMark, send: async () => { order.push("PROVIDER"); return send(); } }); expect(r2.status).toBe(409); expect(order).toEqual(["sms_hook_begin", "sms_hook_mark_sending"]);
  });
});
