import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-30 (founder-authorised narrow Transaction Engine change, 11 December 2026): the refusal DAILY_LIMIT_EXCEEDED raised by the PROPOSED, UNAPPLIED reservation trigger is mapped to a clear customer answer.
// The REAL lib/idempotency.ts and lib/dailyLimit.ts over a fake insert; the routes are checked at SOURCE level (the existing suite checks the NEW_DEVICE_CAP_EXCEEDED mapping the same way); NOT shown: a real route answering over HTTP, or a real database raising the error.
const h = vi.hoisted(() => ({ result: { data: null as unknown, error: null as null | { message: string; code?: string; details?: string | null } }, replay: null as unknown }));
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: () => ({ insert: () => ({ select: () => ({ single: async () => h.result }) }), select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.replay, error: null }) }) }) }) } }));
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { DailyLimitExceededError, isDailyLimitExceeded, dailyLimitMessage, DAILY_LIMIT_DB_MESSAGE } from "../../src/lib/dailyLimit";
import { NewDeviceCapExceededError, isNewDeviceCapExceeded } from "../../src/lib/deviceBinding";

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../src", p), "utf8").replace(/\r\n/g, "\n");
beforeEach(() => { h.result = { data: { id: "t1", status: "pending", reference: "R1" }, error: null }; h.replay = null; });

describe("the customer sentence", () => {
  it("is built from the trigger's detail: the limit and what remains, in the rule engine's own wording", () => {
    expect(dailyLimitMessage("used=40000 requested=20000 limit=50000")).toBe("Daily limit reached. Your account allows ₦50,000 per day. You have ₦10,000 remaining today.");
    expect(dailyLimitMessage("used=50000 requested=1 limit=50000")).toBe("Daily limit reached. Your account allows ₦50,000 per day. You have ₦0 remaining today.");
    expect(dailyLimitMessage("used=45000.00 requested=9000 limit=5000000")).toContain("₦4,955,000 remaining");
  });
  it("falls back to a safe sentence with no figures when the detail is missing or unreadable, and never leaks the raw database text", () => {
    for (const d of [undefined, null, "", "garbage", "used=abc"]) { const m = dailyLimitMessage(d); expect(m).toBe("Daily limit reached. This payment would take you over your daily limit for today."); expect(m).not.toMatch(/DAILY_LIMIT_EXCEEDED|used=|P0001/); }
  });
  it("the typed error carries that sentence and is recognised only as itself", () => {
    const e = new DailyLimitExceededError("used=1 requested=2 limit=3"); expect(isDailyLimitExceeded(e)).toBe(true); expect(e.message).toMatch(/^Daily limit reached/); expect(isDailyLimitExceeded(new Error("DAILY_LIMIT_EXCEEDED"))).toBe(false); expect(isDailyLimitExceeded(new NewDeviceCapExceededError())).toBe(false);
  });
});

describe("insertIdempotentTransaction", () => {
  it("a database refusal DAILY_LIMIT_EXCEEDED becomes the typed error with the customer sentence", async () => {
    h.result = { data: null, error: { message: DAILY_LIMIT_DB_MESSAGE, code: "P0001", details: "used=40000 requested=20000 limit=50000" } };
    const err = await insertIdempotentTransaction({ idempotency_key: "k" }).catch(e => e); expect(isDailyLimitExceeded(err)).toBe(true); expect((err as Error).message).toBe("Daily limit reached. Your account allows ₦50,000 per day. You have ₦10,000 remaining today.");
  });
  it("a refusal with no detail still maps, with the safe sentence", async () => { h.result = { data: null, error: { message: DAILY_LIMIT_DB_MESSAGE, code: "P0001" } }; const err = await insertIdempotentTransaction({}).catch(e => e); expect(isDailyLimitExceeded(err)).toBe(true); expect((err as Error).message).toContain("over your daily limit"); });
  it("unrelated mappings are unchanged: the new-device cap still maps to its own error (and not the daily one)", async () => {
    h.result = { data: null, error: { message: "NEW_DEVICE_CAP_EXCEEDED", code: "P0001" } }; const err = await insertIdempotentTransaction({}).catch(e => e); expect(isNewDeviceCapExceeded(err)).toBe(true); expect(isDailyLimitExceeded(err)).toBe(false);
  });
  it("idempotency semantics are unchanged: a duplicate key still returns the original as a replay, an unknown error is still a plain error, success is still success", async () => {
    h.result = { data: null, error: { message: "duplicate key", code: "23505" } }; h.replay = { id: "t0", status: "success", reference: "R0" };
    expect(await insertIdempotentTransaction({ idempotency_key: "k" })).toEqual({ isReplay: true, transaction: { transactionId: "t0", status: "success", reference: "R0" } });
    h.result = { data: null, error: { message: "connection reset" } }; const err = await insertIdempotentTransaction({ idempotency_key: "k" }).catch(e => e); expect(err).toBeInstanceOf(Error); expect(isDailyLimitExceeded(err)).toBe(false); expect((err as Error).message).toBe("connection reset");
    h.result = { data: { id: "t9", status: "pending", reference: "R9" }, error: null }; expect((await insertIdempotentTransaction({})).isReplay).toBe(false);
  });
  it("a refused loser with a duplicate key still becomes a replay of the winner (the trigger lets an existing key through; the unique constraint decides)", async () => {
    h.result = { data: null, error: { message: "duplicate key", code: "23505" } }; h.replay = { id: "w", status: "pending", reference: "RW" }; expect((await insertIdempotentTransaction({ idempotency_key: "same" })).isReplay).toBe(true);
  });
});

describe("every outward-payment route answers it (source trace)", () => {
  const files: [string, number][] = [["routes/wallet.ts", 3], ["routes/utilities.ts", 4]];
  for (const [file, expected] of files) it(`${file}: each of the ${expected} insert-failure branches that maps the new-device cap also maps the daily limit to a 403 with code DAILY_LIMIT_EXCEEDED, right after it`, () => {
    const s = src(file); expect(s).toContain('import { isDailyLimitExceeded } from "../lib/dailyLimit";');
    const device = [...s.matchAll(/if \(isNewDeviceCapExceeded\(err\)\)/g)].length, daily = [...s.matchAll(/if \(isDailyLimitExceeded\(err\)\) \{[^\n]*\n\s*res\.status\(403\)\.json\(\{ error: err\.message, code: "DAILY_LIMIT_EXCEEDED" \}\);\n\s*return;\n\s*\}/g)].length;
    expect(device).toBe(expected); expect(daily).toBe(device);
    for (const m of s.matchAll(/if \(isNewDeviceCapExceeded\(err\)\) \{[\s\S]*?\n(\s*)\}\n(\s*)if \(isDailyLimitExceeded\(err\)\)/g)) expect(m[0]).toContain("NEW_DEVICE_CAP_EXCEEDED");
  });
  it("scheduled airtime: the typed refusal reaches failScheduled with its customer sentence (no raw database text)", () => {
    const s = src("lib/scheduledPayments.ts"); expect(s).toContain("} catch (err) {\n    return failScheduled((err as Error).message);\n  }");
  });
  it("the mapping is a typed error, so no route can leak the database message: the raw code string appears only in the mapping helpers", () => {
    for (const f of ["routes/wallet.ts", "routes/utilities.ts", "lib/scheduledPayments.ts"]) expect(src(f).match(/DAILY_LIMIT_EXCEEDED/g)?.length ?? 0).toBe(f === "lib/scheduledPayments.ts" ? 0 : f === "routes/wallet.ts" ? 3 : 4);
  });
});
