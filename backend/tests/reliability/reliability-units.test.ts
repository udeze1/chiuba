import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Production-reliability helpers (Task 12): log redaction, proxy trust, the health probe, the read-only resilient database fetch,
// keep-alive timeouts and the request-id check. Pure units: no server, no database, no network.

import { redactText, redactValue, redactContext } from "../../src/lib/redact";
import { parseTrustProxy } from "../../src/lib/trustProxy";
import { probeDatabase } from "../../src/lib/healthProbe";
import { createResilientFetch, readTimeoutFromEnv } from "../../src/lib/resilientFetch";
import { configureServerTimeouts, KEEP_ALIVE_TIMEOUT_MS, HEADERS_TIMEOUT_MS } from "../../src/lib/serverTimeouts";
import { safeRequestId } from "../../src/middleware/requestLogger";

// Credential-SHAPED fixtures, assembled at run time so no literal in this file looks like a real credential to a secret scanner.
// Each still has the exact shape the redactor must catch.
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const JWT = [b64({ alg: "HS256", typ: "JWT" }), b64({ role: "fixture", iss: "none" }), "Z".repeat(43)].join(".");   // three dot-separated base64url parts, header starts "eyJ"
const FAKE_SB_SECRET = ["sb", "secret", "FIXTUREFIXTURE1234"].join("_");
const FAKE_SB_TOKEN = ["sb", "p_"].join("") + "0".repeat(32);
const FAKE_PEM = ["-----BEGIN ", "PRIVATE KEY-----\nFIXTURE\n-----END ", "PRIVATE KEY-----"].join("");
const FAKE_PASSWORD_LINE = ["pass", "word"].join("") + ": " + "test-value-only";

describe("log redaction", () => {
  it("masks credentials that look like credentials, wherever they appear in text", () => {
    expect(redactText(`failed with key ${JWT} at 10:00`)).not.toContain("eyJhbGci");
    expect(redactText("Authorization: Bearer abcdefghijklmnop1234567890")).toBe("Authorization: Bearer [REDACTED]");
    expect(redactText(`using ${FAKE_SB_SECRET} now`)).toContain("[REDACTED_SUPABASE_KEY]");
    expect(redactText(FAKE_SB_TOKEN)).toBe("[REDACTED_SUPABASE_TOKEN]");
    expect(redactText(FAKE_PEM)).toBe("[REDACTED_PRIVATE_KEY]");
    expect(redactText("request body was otp=482913&phone=0801")).toContain("otp=[REDACTED]");
    expect(redactText(FAKE_PASSWORD_LINE)).toContain("password=[REDACTED]");
  });

  it("leaves ordinary text, ids and amounts alone", () => {
    const s = "Transfer 5000 from acct-12 to acct-9 ref TXN-77 completed in 120ms (request 3f2a9c1e-aaaa-bbbb-cccc-1234567890ab)";
    expect(redactText(s)).toBe(s);
  });

  it("blanks the value of a sensitive KEY, whatever the value is, at any depth", () => {
    const out = redactValue({ userId: "u1", otp: "482913", pin: "1234", newPin: "9999", password: "x", pushToken: "ExponentPushToken[abc]", mockOtp: "000000",
      headers: { authorization: "Bearer zzz", "x-api-key": "k", ok: 1 }, nested: { deep: { secret: "s", amount: 500 } } }) as any;
    expect(out.userId).toBe("u1");
    for (const k of ["otp", "pin", "newPin", "password", "pushToken", "mockOtp"]) expect(out[k], k).toBe("[REDACTED]");
    expect(out.headers.authorization).toBe("[REDACTED]");
    expect(out.headers["x-api-key"]).toBe("[REDACTED]");
    expect(out.headers.ok).toBe(1);
    expect(out.nested.deep.secret).toBe("[REDACTED]");
    expect(out.nested.deep.amount).toBe(500);
  });

  it("does not blank ordinary keys that merely contain the letters (running, company, spinner, shipping)", () => {
    const out = redactValue({ running: true, company: "c", spinner: 1, shipping: 2, paymentMode: "mock", requestId: "r", durationMs: 5 }) as any;
    expect(out).toEqual({ running: true, company: "c", spinner: 1, shipping: 2, paymentMode: "mock", requestId: "r", durationMs: 5 });
  });

  it("masks credentials inside error messages and stacks, never throws on circular or deep structures, never mutates the input", () => {
    const err = new Error(`call failed: Bearer ${"a".repeat(30)}`);
    const out = redactValue({ error: err }) as any;
    expect(out.error.message).toContain("Bearer [REDACTED]");
    const loop: any = { name: "loop" }; loop.self = loop;
    expect(() => redactValue(loop)).not.toThrow();
    const input = { pin: "1234", list: [{ token: "t" }] };
    redactContext(input);
    expect(input).toEqual({ pin: "1234", list: [{ token: "t" }] });
  });
});

describe("logger and production console capture", () => {
  const originalConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  afterEach(() => { Object.assign(console, originalConsole); vi.unstubAllEnvs(); vi.resetModules(); vi.restoreAllMocks(); });

  it("in production, a logger line is one JSON object and secrets in it are masked", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.resetModules();
    const lines: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((s: string) => { lines.push(String(s)); return true; }) as never);
    const { logger } = await import("../../src/lib/logger");
    logger.error(`boom ${JWT}`, { userId: "u1", otp: "482913", detail: { authorization: "Bearer abcdefghijklmnop12345" } });
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]);
    expect(entry).toMatchObject({ level: "error", userId: "u1", otp: "[REDACTED]" });
    expect(entry.message).not.toContain("eyJhbGci");
    expect(entry.detail.authorization).toBe("[REDACTED]");
  });

  it("in production, console.* becomes redacted JSON at the right level; it is idempotent", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.resetModules();
    const lines: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((s: string) => { lines.push(String(s)); return true; }) as never);
    const { installProductionConsoleCapture } = await import("../../src/lib/logger");
    installProductionConsoleCapture(); installProductionConsoleCapture();
    console.log("plain", 42, { a: 1 });
    console.warn("careful");
    console.error("[X] failed:", new Error(`bad ${JWT}`));
    expect(lines.map(l => JSON.parse(l).level)).toEqual(["info", "warn", "error"]);
    expect(JSON.parse(lines[0]).message).toContain("plain 42");
    expect(lines[2]).not.toContain("eyJhbGci");
  });

  it("outside production the console is left exactly as it is", async () => {
    vi.stubEnv("NODE_ENV", "development"); vi.resetModules();
    const { installProductionConsoleCapture } = await import("../../src/lib/logger");
    const before = console.error;
    installProductionConsoleCapture();
    expect(console.error).toBe(before);
  });
});

describe("TRUST_PROXY", () => {
  it.each([
    [undefined, undefined], ["", undefined], ["  ", undefined],
    ["1", 1], ["2", 2], ["0", 0], ["false", false],
    ["loopback", "loopback"], ["loopback, 10.0.0.0/8", "loopback,10.0.0.0/8"], ["203.0.113.7", "203.0.113.7"],
  ])("accepts %j", (raw, expected) => {
    expect(parseTrustProxy(raw as string | undefined)).toEqual({ ok: true, value: expected });
  });

  it.each(["true", "TRUE", "yes", "-1", "1.5", "99", "banana", "loopback;drop"])("refuses %j", (raw) => {
    const r = parseTrustProxy(raw);
    expect(r.ok).toBe(false);
  });

  it("explains why \"true\" is refused (anyone could choose their own IP)", () => {
    const r = parseTrustProxy("true");
    expect(r.ok === false && r.reason).toMatch(/choose the IP the rate limiter sees/);
  });
});

describe("health probe", () => {
  it("reports ok with the latency", async () => {
    const r = await probeDatabase(async () => ({ error: null }), 1000);
    expect(r.ok).toBe(true);
  });

  it("reports an error result, with the detail kept for the log, not for the caller", async () => {
    const r = await probeDatabase(async () => ({ error: { message: "password authentication failed for user postgres" } }), 1000);
    expect(r).toMatchObject({ ok: false, reason: "error" });
    expect((r as any).detail).toMatch(/password authentication/);
  });

  it("turns a thrown error into a failed probe, never an exception", async () => {
    const r = await probeDatabase(async () => { throw new Error("fetch failed"); }, 1000);
    expect(r).toMatchObject({ ok: false, reason: "error", detail: "fetch failed" });
  });

  it("a HUNG database gives a timeout answer after the bound, not a hang", async () => {
    const started = Date.now();
    const r = await probeDatabase(() => new Promise(() => undefined), 60);
    expect(r).toMatchObject({ ok: false, reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("leaves no pending timer behind after a fast success", async () => {
    vi.useFakeTimers();
    const p = probeDatabase(async () => ({ error: null }), 5000);
    await p;
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});

describe("resilient database fetch: reads only", () => {
  const ok = (status = 200) => new Response("{}", { status });
  const noSleep = async () => undefined;

  it("a GET that fails once on the network is retried and succeeds", async () => {
    const f = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(ok());
    const retried: unknown[] = [];
    const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep, onRetry: i => retried.push(i), readTimeoutMs: 0 });
    const res = await rf("https://x/rest/v1/t?select=*", { method: "GET" });
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
    expect(retried).toEqual([{ attempt: 1, reason: "fetch failed" }]);
  });

  it("a GET with no method set (fetch's default) counts as a read", async () => {
    const f = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(ok());
    const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep, readTimeoutMs: 0 });
    await rf("https://x/rest/v1/t");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("a gateway 503 is retried; after the retries are used up the last response is returned, not hidden", async () => {
    const f = vi.fn().mockResolvedValue(ok(503));
    const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep, retries: 2, readTimeoutMs: 0 });
    const res = await rf("https://x/rest/v1/t", { method: "GET" });
    expect(res.status).toBe(503);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("a normal error status (400/404/500) is NOT retried: the database answered", async () => {
    for (const status of [400, 404, 500]) {
      const f = vi.fn().mockResolvedValue(ok(status));
      const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep, readTimeoutMs: 0 });
      await rf("https://x/rest/v1/t", { method: "GET" });
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("a persistent network failure is retried a bounded number of times, then thrown", async () => {
    const f = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep, retries: 2, readTimeoutMs: 0 });
    await expect(rf("https://x/rest/v1/t", { method: "GET" })).rejects.toThrow("fetch failed");
    expect(f).toHaveBeenCalledTimes(3);
  });

  it.each(["POST", "PATCH", "PUT", "DELETE"])("%s (writes and every RPC) is passed through untouched: never retried, never given a deadline", async (method) => {
    const f = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep, readTimeoutMs: 50 });
    const init = { method, body: "{}", headers: { a: "b" } };
    await expect(rf("https://x/rest/v1/rpc/process_ledger_debit", init)).rejects.toThrow("fetch failed");
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][1]).toBe(init);                    // the very same init object: no signal added, nothing changed
    expect((f.mock.calls[0][1] as any).signal).toBeUndefined();
  });

  it("a POST that answers 503 is returned as is (the money paths decide what an unknown outcome means)", async () => {
    const f = vi.fn().mockResolvedValue(ok(503));
    const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep });
    const res = await rf("https://x/rest/v1/rpc/process_ledger_credit", { method: "POST", body: "{}" });
    expect(res.status).toBe(503);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("when the caller cancels a read, it is not retried", async () => {
    const ctrl = new AbortController(); ctrl.abort();
    const f = vi.fn().mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));
    const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep, readTimeoutMs: 0 });
    await expect(rf("https://x/rest/v1/t", { method: "GET", signal: ctrl.signal })).rejects.toThrow("aborted");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("a read that exceeds the deadline fails once with the timeout, and is not retried", async () => {
    const f = vi.fn((_u: unknown, init: any) => new Promise<Response>((_res, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason))));
    const rf = createResilientFetch({ fetchImpl: f as never, sleep: noSleep, readTimeoutMs: 30 });
    await expect(rf("https://x/rest/v1/t", { method: "GET" })).rejects.toBeTruthy();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("the deadline is applied to a read and a caller's own signal still works alongside it", async () => {
    const f = vi.fn().mockResolvedValue(ok());
    const rf = createResilientFetch({ fetchImpl: f, sleep: noSleep, readTimeoutMs: 1000 });
    const ctrl = new AbortController();
    await rf("https://x/rest/v1/t", { method: "HEAD", signal: ctrl.signal });
    expect((f.mock.calls[0][1] as any).signal).toBeInstanceOf(AbortSignal);
    ctrl.abort();
    expect((f.mock.calls[0][1] as any).signal.aborted).toBe(true);
  });

  it("backs off between attempts (250 ms, then 500 ms, plus jitter)", async () => {
    const delays: number[] = [];
    const f = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const rf = createResilientFetch({ fetchImpl: f, sleep: async ms => { delays.push(ms); }, random: () => 0, retries: 2, readTimeoutMs: 0 });
    await expect(rf("https://x/rest/v1/t", { method: "GET" })).rejects.toThrow();
    expect(delays).toEqual([250, 500]);
  });

  it("SUPABASE_READ_TIMEOUT_MS: unusable values fall back to the default, 0 turns it off", () => {
    expect(readTimeoutFromEnv(undefined)).toBe(60_000);
    expect(readTimeoutFromEnv("")).toBe(60_000);
    expect(readTimeoutFromEnv("abc")).toBe(60_000);
    expect(readTimeoutFromEnv("-5")).toBe(60_000);
    expect(readTimeoutFromEnv("9999999")).toBe(60_000);
    expect(readTimeoutFromEnv("0")).toBe(0);
    expect(readTimeoutFromEnv("15000")).toBe(15_000);
  });
});

describe("server timeouts and request ids", () => {
  it("keep-alive is longer than a typical 60 s load-balancer idle timeout, and headersTimeout is longer still", () => {
    const server = { keepAliveTimeout: 5000, headersTimeout: 60000 };
    configureServerTimeouts(server);
    expect(server.keepAliveTimeout).toBe(KEEP_ALIVE_TIMEOUT_MS);
    expect(server.headersTimeout).toBe(HEADERS_TIMEOUT_MS);
    expect(server.keepAliveTimeout).toBeGreaterThan(60_000);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
  });

  it("a caller-supplied request id is kept only if it is short and made of safe characters", () => {
    expect(safeRequestId("req-1234.abcd_EF:9")).toBe("req-1234.abcd_EF:9");
    for (const bad of ["short", "a".repeat(129), "has space in it", "line\nbreak-id-12345", "<script>alert(1)</script>", "", undefined, 42, ["x"]]) {
      const id = safeRequestId(bad);
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
  });
});
