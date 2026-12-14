import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// D-MF-16: the VFD sandbox integration must be impossible to enable by accident, must only ever reach VFD's DEV host,
// and must map provider answers to outcomes conservatively. Isolated: fetch is stubbed, no network, no credentials used.

import { evaluateVfdLiveConfig, assertVfdDevHost, VFD_DEV_HOST } from "../../src/lib/payments/vfdSandboxGuard";

const good = { VFD_MOCK_MODE: "false", VFD_SANDBOX_LIVE: "true", VFD_BASE_URL: `https://${VFD_DEV_HOST}`, VFD_CLIENT_ID: "x", VFD_CLIENT_SECRET: "y", NODE_ENV: "development" };

describe("sandbox switch: fail closed", () => {
  it("passes only when every condition holds", () => { expect(evaluateVfdLiveConfig(good)).toEqual({ ok: true, environment: "sandbox" }); });
  it.each([
    ["mock mode default (unset)", { ...good, VFD_MOCK_MODE: undefined }],
    ["mock mode on", { ...good, VFD_MOCK_MODE: "true" }],
    ["sandbox switch unset", { ...good, VFD_SANDBOX_LIVE: undefined }],
    ["sandbox switch not exactly true", { ...good, VFD_SANDBOX_LIVE: "TRUE" }],
    ["sandbox switch 1", { ...good, VFD_SANDBOX_LIVE: "1" }],
    ["production NODE_ENV", { ...good, NODE_ENV: "production" }],
    ["production VFD host", { ...good, VFD_BASE_URL: "https://api-apps.vfdbank.systems" }],
    ["look-alike host suffix", { ...good, VFD_BASE_URL: `https://${VFD_DEV_HOST}.evil.example` }],
    ["look-alike host prefix", { ...good, VFD_BASE_URL: `https://evil.${VFD_DEV_HOST}` }],
    ["user-info trick", { ...good, VFD_BASE_URL: `https://${VFD_DEV_HOST}@evil.example` }],
    ["plain http", { ...good, VFD_BASE_URL: `http://${VFD_DEV_HOST}` }],
    ["odd port", { ...good, VFD_BASE_URL: `https://${VFD_DEV_HOST}:8443` }],
    ["unparseable url", { ...good, VFD_BASE_URL: "not a url" }],
    ["missing url", { ...good, VFD_BASE_URL: undefined }],
    ["missing credentials", { ...good, VFD_CLIENT_SECRET: undefined }],
  ])("refuses: %s", (_n, env) => { expect(evaluateVfdLiveConfig(env as Record<string, string | undefined>).ok).toBe(false); });
  it("assertVfdDevHost accepts DEV and rejects the production host", () => {
    expect(() => assertVfdDevHost(`https://${VFD_DEV_HOST}`)).not.toThrow();
    expect(() => assertVfdDevHost("https://api-apps.vfdbank.systems")).toThrow(/only the DEV sandbox host/);
  });
});

describe("live operations: refusal and status mapping", () => {
  const saved = { ...process.env };
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { process.env = { ...saved }; vi.unstubAllGlobals(); });

  it("with the sandbox switch off, every live call is refused as NOT SENT and makes no network request", async () => {
    process.env = { ...saved, VFD_MOCK_MODE: "false", VFD_SANDBOX_LIVE: undefined as unknown as string };
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const { ProviderNotSentError } = await import("../../src/lib/payments/PaymentProvider");
    const live = await import("../../src/lib/payments/vfdLive");
    await expect(live.liveTransfer({ amount: 100, destinationAccountNumber: "1", destinationBankCode: "999999", narration: "n", reference: "R" })).rejects.toBeInstanceOf(ProviderNotSentError);
    await expect(live.liveCheckStatus("R")).rejects.toBeInstanceOf(ProviderNotSentError);
    await expect(live.liveBalance()).rejects.toBeInstanceOf(ProviderNotSentError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("the HTTP client itself refuses a production host before any request", async () => {
    process.env = { ...saved, VFD_BASE_URL: "https://api-apps.vfdbank.systems", VFD_CLIENT_ID: "a", VFD_CLIENT_SECRET: "b" };
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const c = await import("../../src/lib/payments/vfdHttpClient");
    c.clearCachedAccessTokenForTests();
    await expect(c.getAccessToken()).rejects.toThrow(/only the DEV sandbox host/);
    await expect(c.transactionStatusQuery({ reference: "R" })).rejects.toThrow(/only the DEV sandbox host/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  async function withSandbox(statusEnvelope: unknown, httpStatus = 200) {
    process.env = { ...saved, VFD_MOCK_MODE: "false", VFD_SANDBOX_LIVE: "true", VFD_BASE_URL: `https://${VFD_DEV_HOST}`, VFD_CLIENT_ID: "a", VFD_CLIENT_SECRET: "b", NODE_ENV: "development" };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("baasauth/token")) return new Response(JSON.stringify({ status: "00", data: { access_token: "t", expires_in: 3600 } }), { status: 200 });
      return new Response(JSON.stringify(statusEnvelope), { status: httpStatus });
    }));
    const c = await import("../../src/lib/payments/vfdHttpClient"); c.clearCachedAccessTokenForTests();
    return import("../../src/lib/payments/vfdLive");
  }
  const tsq = (code: string, txn = "R1") => ({ status: "00", message: "Successful Transaction Retrieval", data: { TxnId: txn, transactionStatus: code } });

  it("status query: 00 is success, labelled as sandbox evidence", async () => {
    const live = await withSandbox(tsq("00")); const r = await live.liveCheckStatus("R1");
    expect(r.success).toBe(true); expect(r.status).toBe("success"); expect(r.message).toContain("not settlement evidence");
  });
  it("status query: a documented FAILED code is failed only from a status query", async () => {
    const live = await withSandbox(tsq("21")); const r = await live.liveCheckStatus("R1");
    expect(r.success).toBe(false); expect(r.status).toBe("failed");
  });
  it.each(["09", "01", "25", "94", "96", "500"])("status query: pending code %s is NOT failed", async (code) => {
    const live = await withSandbox(tsq(code)); const r = await live.liveCheckStatus("R1");
    expect(r.status).toBe("pending");
  });
  it("status query: an undocumented code is unknown (pending), never failed", async () => {
    const live = await withSandbox(tsq("777")); expect((await live.liveCheckStatus("R1")).status).toBe("pending");
  });
  it("status query: 108 'No Transaction!' is unknown, never failed", async () => {
    const live = await withSandbox({ status: "108", message: "No Transaction!" }, 404); expect((await live.liveCheckStatus("R1")).status).toBe("pending");
  });
  it("status query: an answer about a DIFFERENT reference is not trusted", async () => {
    const live = await withSandbox(tsq("00", "SOMEONE-ELSE")); const r = await live.liveCheckStatus("R1");
    expect(r.status).toBe("pending"); expect(r.success).toBe(false);
  });
  it("status query: a network failure throws (no answer), it does not become failed", async () => {
    process.env = { ...saved, VFD_MOCK_MODE: "false", VFD_SANDBOX_LIVE: "true", VFD_BASE_URL: `https://${VFD_DEV_HOST}`, VFD_CLIENT_ID: "a", VFD_CLIENT_SECRET: "b", NODE_ENV: "development" };
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("socket hang up"); }));
    const c = await import("../../src/lib/payments/vfdHttpClient"); c.clearCachedAccessTokenForTests();
    const live = await import("../../src/lib/payments/vfdLive");
    await expect(live.liveCheckStatus("R1")).rejects.toThrow();
  });
});

describe("provider error handling is safe (no blind retry of money, no refund on a 500)", () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; vi.unstubAllGlobals(); vi.resetModules(); });
  it("backoff grows exponentially, is capped, and jitter stays within 50-100% of the step", async () => {
    const { backoffDelayMs } = await import("../../src/lib/payments/vfdLive");
    expect(backoffDelayMs(0, 1000, 8000, () => 1)).toBe(1000); expect(backoffDelayMs(1, 1000, 8000, () => 1)).toBe(2000); expect(backoffDelayMs(2, 1000, 8000, () => 1)).toBe(4000); expect(backoffDelayMs(9, 1000, 8000, () => 1)).toBe(8000);
    expect(backoffDelayMs(2, 1000, 8000, () => 0)).toBe(2000);
  });
  it("a read-only call is retried a bounded number of times and then fails; a 'not found' answer is not retried", async () => {
    const { retryRead } = await import("../../src/lib/payments/vfdLive");
    let n = 0; await expect(retryRead(async () => { n++; throw new Error("Runtime Error"); }, 3, 1)).rejects.toThrow(); expect(n).toBe(3);
    let m = 0; await expect(retryRead(async () => { m++; throw new Error("failed: status=104 Account Not Found"); }, 3, 1)).rejects.toThrow(); expect(m).toBe(1);
    let k = 0; expect(await retryRead(async () => { k++; if (k < 3) throw new Error("x"); return "ok"; }, 4, 1)).toBe("ok");
  });
  async function sandboxWith(transferAnswer: () => Response | Promise<Response>) {
    process.env = { ...saved, VFD_MOCK_MODE: "false", VFD_SANDBOX_LIVE: "true", VFD_BASE_URL: `https://${VFD_DEV_HOST}`, VFD_CLIENT_ID: "a", VFD_CLIENT_SECRET: "b", NODE_ENV: "development" };
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url)); calls.push(`${init?.method ?? "GET"} ${u.pathname.split("wallet2")[1] ?? u.pathname}`);
      if (u.pathname.includes("baasauth")) return new Response(JSON.stringify({ status: "00", data: { access_token: "t", expires_in: 3600 } }), { status: 200 });
      if (u.pathname.endsWith("/account/enquiry")) return new Response(JSON.stringify({ status: "00", data: { accountNo: "1", accountBalance: "10", accountId: "i", client: "c", clientId: "ci", savingsProductName: "p" } }), { status: 200 });
      if (u.pathname.endsWith("/transfer/recipient")) return new Response(JSON.stringify({ status: "00", data: { name: "N", clientId: "x", account: { number: "2", id: "y" }, status: "ok", currency: "NGN", bank: "999999" } }), { status: 200 });
      if (u.pathname.endsWith("/transfer")) return transferAnswer();
      return new Response("{}", { status: 404 });
    }));
    const c = await import("../../src/lib/payments/vfdHttpClient"); c.clearCachedAccessTokenForTests();
    return { live: await import("../../src/lib/payments/vfdLive"), calls };
  };
  const pay = { amount: 100, destinationAccountNumber: "2", destinationBankCode: "999999", narration: "n", reference: "R-1" };
  it("an HTTP 500 from the transfer endpoint is reported PENDING (not failed, not success) and the transfer is sent exactly once", async () => {
    const { live, calls } = await sandboxWith(() => new Response(JSON.stringify({ status: "500", message: "Pending State....run tsq" }), { status: 500 }));
    const r = await live.liveTransfer(pay); expect(r.success).toBe(false); expect(r.status).toBe("pending"); expect(r.status).not.toBe("failed");
    expect(calls.filter(c => c.startsWith("POST /transfer")).length).toBe(1);
  });
  it("a dropped connection AFTER the transfer request is a plain error (outcome unknown), never 'not sent', and the transfer is not repeated", async () => {
    const { live, calls } = await sandboxWith(() => { throw new TypeError("fetch failed"); });
    const { ProviderNotSentError } = await import("../../src/lib/payments/PaymentProvider");
    const err = await live.liveTransfer(pay).catch(e => e); expect(err).toBeInstanceOf(Error); expect(err).not.toBeInstanceOf(ProviderNotSentError);
    expect(calls.filter(c => c.startsWith("POST /transfer")).length).toBe(1);
  });
  it("a non-JSON answer to the transfer is also unknown (plain error), not failure", async () => {
    const { live } = await sandboxWith(() => new Response("<html>bad gateway</html>", { status: 502 }));
    const { ProviderNotSentError } = await import("../../src/lib/payments/PaymentProvider");
    const err = await live.liveTransfer(pay).catch(e => e); expect(err).toBeInstanceOf(Error); expect(err).not.toBeInstanceOf(ProviderNotSentError);
  });
});
