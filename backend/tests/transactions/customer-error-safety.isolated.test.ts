import { describe, it, expect, vi } from "vitest";
import { respondWithSafeProviderError, PROVIDER_UNREACHABLE_MESSAGE, GENERIC_FAILURE_MESSAGE } from "../../src/lib/customerErrors";
import { ProviderNotSentError } from "../../src/lib/payments/PaymentProvider";
import { logger } from "../../src/lib/logger";

// A provider failure must never show provider internals to a customer; the technical detail goes to the (redacting) structured log with the request id.
const mk = () => { const out: { status?: number; body?: Record<string, unknown> } = {}; const res = { headersSent: false, status(n: number) { out.status = n; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; } }; return { res: res as never, out }; };
const req = { requestId: "req-1234abcd", userId: "user-1" } as never;
const RAW = "VFD name enquiry did not return an answer: VFD request to /transfer/recipient failed: status=unknown message=Runtime Error Bearer abcdefghijklmnop1234567890";

describe("customer-facing provider errors", () => {
  it("a provider failure before anything was sent: 503, a safe sentence saying nothing was charged, a reference, and NO provider text", () => {
    const spy = vi.spyOn(logger, "error").mockImplementation(() => undefined); const { res, out } = mk();
    respondWithSafeProviderError(req, res, new ProviderNotSentError(RAW), "withdraw");
    expect(out.status).toBe(503); expect(out.body).toMatchObject({ error: PROVIDER_UNREACHABLE_MESSAGE, code: "PROVIDER_UNAVAILABLE", requestId: "req-1234abcd" });
    const shown = JSON.stringify(out.body); for (const leak of ["VFD", "Runtime Error", "recipient", "status=", "Bearer", "abcdefghij"]) expect(shown).not.toContain(leak);
    expect(spy).toHaveBeenCalledTimes(1);
    const [, ctx] = spy.mock.calls[0] as [string, Record<string, unknown>];
    expect(ctx).toMatchObject({ operation: "withdraw", requestId: "req-1234abcd", userId: "user-1", notSent: true });   // diagnostic evidence kept (the logger redacts tokens before writing)
    expect(String(ctx.error)).toContain("Runtime Error"); spy.mockRestore();
  });
  it("any other failure: 500 with the generic message only (never the raw message), and it never claims nothing was charged", () => {
    const spy = vi.spyOn(logger, "error").mockImplementation(() => undefined); const { res, out } = mk();
    respondWithSafeProviderError(req, res, new Error("duplicate key value violates unique constraint \"ledger_entries_pkey\""), "verify_account");
    expect(out.status).toBe(500); expect(out.body!.error).toBe(GENERIC_FAILURE_MESSAGE); expect(JSON.stringify(out.body)).not.toMatch(/constraint|ledger_entries/); expect(String(out.body!.error)).not.toMatch(/Nothing was charged/);
    spy.mockRestore();
  });
  it("does not respond twice when headers were already sent", () => {
    const spy = vi.spyOn(logger, "error").mockImplementation(() => undefined); const { res, out } = mk(); (res as unknown as { headersSent: boolean }).headersSent = true;
    respondWithSafeProviderError(req, res, new Error("x"), "withdraw"); expect(out.status).toBeUndefined(); spy.mockRestore();
  });
  it("the three wallet routes use it (no raw err.message reaches the response)", async () => {
    const fs = await import("node:fs"); const src = fs.readFileSync(new URL("../../src/routes/wallet.ts", import.meta.url), "utf8");
    for (const op of ['"resolve_bank_account"', '"withdraw"', '"verify_account"']) expect(src).toContain(`respondWithSafeProviderError(req, res, err, ${op}`);
  });
});

import { safeClientMessage, isInternalErrorText } from "../../src/lib/customerErrors";
describe("masking internal error text in customer-facing handlers", () => {
  const FALLBACK = "Failed to fetch transactions";
  it.each([
    'duplicate key value violates unique constraint "ledger_entries_pkey"', 'relation "public.accounts" does not exist', 'column "balance" does not exist', 'invalid input syntax for type uuid: "abc"',
    "PGRST116 JSON object requested, multiple (or no) rows returned", "permission denied for table accounts", 'new row violates row-level security policy for table "accounts"',
    "Could not find the function public.process_ledger_debit in the schema cache", "fetch failed", "connect ECONNREFUSED 127.0.0.1:5432", "socket hang up",
    "VFD name enquiry did not return an answer: status=unknown message=Runtime Error", "Bearer abcdefghijklmnop12345", "supabase service role key missing", "Cannot read properties of undefined (reading 'id')",
    "undefined", "x".repeat(300),
  ])("withheld and replaced by the handler's fallback: %s", (msg) => {
    const spy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    expect(safeClientMessage(new Error(msg), FALLBACK)).toBe(FALLBACK); expect(spy).toHaveBeenCalledTimes(1);
    expect(String((spy.mock.calls[0] as unknown[])[1] && ((spy.mock.calls[0] as unknown[])[1] as Record<string, unknown>).error)).toContain(msg.slice(0, 20));   // the raw text is kept in the log
    spy.mockRestore();
  });
  it.each(["Insufficient funds", "That code has expired. Please request a new one.", "Group not found", "You are not a member of this group", "Amount must be at least ₦100", "Daily limit reached. Your Tier 1 account allows ₦50,000 per day."])("customer-safe business message passes through unchanged: %s", (msg) => {
    expect(safeClientMessage(new Error(msg), FALLBACK)).toBe(msg);
  });
  it("runtime programming errors (TypeError, ReferenceError, RangeError) and non-Error throws are always masked", () => {
    const spy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    for (const e of [new TypeError("x is not iterable"), new ReferenceError("y"), new RangeError("z"), "a string", { message: "obj" }, null]) expect(safeClientMessage(e, FALLBACK)).toBe(FALLBACK);
    expect(isInternalErrorText(new Error("Insufficient funds"))).toBe(false); spy.mockRestore();
  });
  it("no customer-facing route file answers with a raw `err.message` any more (only the masking helper, a business error class, or a server-side log)", async () => {
    const fs = await import("node:fs");
    for (const f of ["wallet", "utilities", "groups", "notifications", "referrals", "support", "auth"]) {
      const src = fs.readFileSync(new URL(`../../src/routes/${f}.ts`, import.meta.url), "utf8");
      const raw = src.split(/\r?\n/).filter(l => /json\(/.test(l) && /err instanceof Error \? err\.message/.test(l));
      expect(raw, f).toEqual([]);
    }
  });
});
