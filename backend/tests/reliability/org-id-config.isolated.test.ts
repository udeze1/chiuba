import { describe, it, expect, vi, afterEach } from "vitest";
import { orgIdConfigIssue, validateEnv } from "../../src/lib/env";

// R-01 (Day 107) ISOLATED: the CHIUBA_ORG_ID configuration contract. No database, no server. Pure function plus the real validateEnv() with process.exit intercepted.
// Why it exists: a deployment without the organisation uuid used to answer HTTP 500 on every organisation-scoped administrator write ("invalid input syntax for type uuid: chiuba-main") with no hint of the cause.
const GOOD = "94b405cd-2136-4a48-8535-5128f681dd0c";

describe("orgIdConfigIssue (pure)", () => {
  it("production: missing or empty is FATAL with an actionable message; a uuid is accepted", () => {
    for (const v of [undefined, ""]) { const r = orgIdConfigIssue({ CHIUBA_ORG_ID: v }, true); expect(r?.fatal).toBe(true); expect(r?.message).toMatch(/CHIUBA_ORG_ID is required in production/); }
    expect(orgIdConfigIssue({ CHIUBA_ORG_ID: GOOD }, true)).toBeNull();
    expect(orgIdConfigIssue({ CHIUBA_ORG_ID: GOOD.toUpperCase() }, true)).toBeNull();
  });
  it("outside production: missing is a WARNING (not fatal) that names the consequence; a uuid is accepted", () => {
    const r = orgIdConfigIssue({}, false); expect(r?.fatal).toBe(false); expect(r?.message).toMatch(/HTTP 500/);
    expect(orgIdConfigIssue({ CHIUBA_ORG_ID: GOOD }, false)).toBeNull();
  });
  it("a value that is set but is not a uuid is FATAL in every environment, including the old default 'chiuba-main'; the diagnostic never echoes the value", () => {
    for (const prod of [true, false]) for (const v of ["chiuba-main", "not-a-uuid", "94b405cd-2136-4a48-8535-5128f681dd0", " 94b405cd-2136-4a48-8535-5128f681dd0c", `${GOOD}x`]) {
      const r = orgIdConfigIssue({ CHIUBA_ORG_ID: v }, prod); expect(r?.fatal, `${prod} ${v}`).toBe(true); expect(r?.message).not.toContain(v.trim());
    }
  });
});

describe("validateEnv wiring", () => {
  class Exit extends Error { constructor(public code?: number) { super("exit"); } }
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  const run = (org: string | undefined) => {
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:1"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder"); vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("OTP_MOCK_MODE", "true");
    if (org === undefined) delete process.env.CHIUBA_ORG_ID; else vi.stubEnv("CHIUBA_ORG_ID", org);
    const out: string[] = []; vi.spyOn(process, "exit").mockImplementation(((c?: number) => { throw new Exit(c); }) as never);
    for (const m of ["error", "warn", "log"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { out.push(a.join(" ")); });
    try { validateEnv(); return { code: null as number | null | undefined, out: out.join("\n") }; } catch (e) { if (e instanceof Exit) return { code: e.code, out: out.join("\n") }; throw e; }
  };
  it("a malformed organisation id stops the boot with exit code 1 and the actionable message", () => { const r = run("chiuba-main"); expect(r.code).toBe(1); expect(r.out).toMatch(/must be the organisation uuid/); });
  it("a valid uuid boots silently on this point; an unset value in development boots with the warning", () => {
    expect(run(GOOD).code).toBeNull();
    const r = run(undefined); expect(r.code).toBeNull(); expect(r.out).toMatch(/CHIUBA_ORG_ID is not set/);
  });
});
