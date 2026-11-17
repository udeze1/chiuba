import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The application-side half of the test-origin marker: a production process that finds the database policy OPEN must refuse to run; everything else is allowed. The database enforces the rule itself
// (default-deny policy consulted by triggers); this is the second, independent check. See docs/evidence/money_movement_closure/test_origin_marker_design_2026-11-12.md.
const h = vi.hoisted(() => ({ answer: { data: false as unknown, error: null as null | { message?: string; code?: string } }, calls: 0 }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { rpc: async (fn: string) => { h.calls++; expect(fn).toBe("test_origin_allowed"); return h.answer; } } }));

import { evaluateTestOriginPolicy, assertTestOriginClosedInProduction } from "../../src/lib/testOriginPolicy";

const ORIGINAL = { ...process.env };
beforeEach(() => { h.calls = 0; h.answer = { data: false, error: null }; });
afterEach(() => { process.env = { ...ORIGINAL }; });

describe("evaluateTestOriginPolicy", () => {
  it("production with the policy CLOSED is fine; OPEN is refused with a clear message", () => {
    expect(evaluateTestOriginPolicy({ production: true, answer: { data: false, error: null } })).toMatchObject({ ok: true, installed: true });
    const open = evaluateTestOriginPolicy({ production: true, answer: { data: true, error: null } });
    expect(open.ok).toBe(false); expect(open.message).toMatch(/REFUSING TO RUN/); expect(open.message).toMatch(/production/i);
  });
  it("non-production with the policy open is allowed (that is the point of the policy)", () => {
    expect(evaluateTestOriginPolicy({ production: false, answer: { data: true, error: null } })).toMatchObject({ ok: true, installed: true });
  });
  it("a database WITHOUT the marker (function missing) is 'not installed', never an error: Chiuba-dev today", () => {
    for (const error of [{ code: "PGRST202", message: "Could not find the function public.test_origin_allowed" }, { code: "42883", message: "function test_origin_allowed() does not exist" }]) {
      expect(evaluateTestOriginPolicy({ production: true, answer: { data: null, error } })).toMatchObject({ ok: true, installed: false });
    }
  });
  it("an unreadable policy does not block a boot (the database triggers still enforce it) but says so", () => {
    const v = evaluateTestOriginPolicy({ production: true, answer: { data: null, error: { message: "connection reset" } } });
    expect(v.ok).toBe(true); expect(v.installed).toBe(true); expect(v.message).toMatch(/could not be read/);
  });
  it("only an explicit TRUE means open: null, 'true' text and other values do not", () => {
    for (const data of [null, undefined, "true", 1, {}]) expect(evaluateTestOriginPolicy({ production: true, answer: { data, error: null } }).ok).toBe(true);
  });
});

describe("assertTestOriginClosedInProduction", () => {
  it("does nothing and asks nothing outside production", async () => {
    process.env.NODE_ENV = "development"; delete process.env.APP_ENV; h.answer = { data: true, error: null };
    expect(await assertTestOriginClosedInProduction()).toBeNull(); expect(h.calls).toBe(0);
  });
  it("in production: passes when closed, throws when open, passes when the marker is not installed", async () => {
    process.env.NODE_ENV = "production";
    h.answer = { data: false, error: null }; expect((await assertTestOriginClosedInProduction())?.ok).toBe(true);
    h.answer = { data: true, error: null }; await expect(assertTestOriginClosedInProduction()).rejects.toThrow(/REFUSING TO RUN/);
    h.answer = { data: null, error: { code: "PGRST202", message: "Could not find the function" } }; expect((await assertTestOriginClosedInProduction())?.installed).toBe(false);
    expect(h.calls).toBe(3);
  });
});
