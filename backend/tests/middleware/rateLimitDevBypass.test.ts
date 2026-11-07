import { describe, it, expect, beforeEach, afterEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { otpRequestLimiter } from "../../src/middleware/rateLimiter";

// ── Focused unit test: the Phase 10 development-only rate-limit bypass ──────
//
// Scope, deliberately narrow, same convention as rateLimiter.test.ts
// (livenessLimiter): imports the real, unmodified otpRequestLimiter export
// and drives it through a real Express app + real HTTP server, no mocking of
// express-rate-limit itself. otpRequestLimiter (max 3/10min, keyed by the
// phone in the request body) stands in for "OTP request limits... resend
// limits" — the exact category Phase 10 names — but the bypass mechanism
// under test (isDevBypassActive() in rateLimiter.ts) is shared, unexported,
// and applied identically to every limiter in that file, so this one
// limiter's behavior is representative of all of them.
//
// The critical property under test is NOT "the bypass works" — it's "the
// bypass can never activate in production, no matter what the flag says."
// That's the one test that actually matters for security; the others just
// confirm the dev-convenience half isn't accidentally broken too.

function buildApp() {
  const app = express();
  app.use(express.json());
  app.post("/test-otp-request", ...otpRequestLimiter, (req, res) => {
    res.status(200).json({ success: true, message: "OTP sent (mock mode)" });
  });
  return app;
}

let server: ReturnType<express.Express["listen"]>;
let baseUrl: string;
let originalNodeEnv: string | undefined;
let originalBypassFlag: string | undefined;

beforeEach(async () => {
  originalNodeEnv = process.env.NODE_ENV;
  originalBypassFlag = process.env.RATE_LIMIT_DEV_BYPASS;

  const app = buildApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  // Never leak a test's env mutation into the next test or another file.
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  if (originalBypassFlag === undefined) delete process.env.RATE_LIMIT_DEV_BYPASS;
  else process.env.RATE_LIMIT_DEV_BYPASS = originalBypassFlag;
});

async function requestOtp(phone: string) {
  const res = await fetch(`${baseUrl}/test-otp-request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone }),
  });
  return { status: res.status, body: await res.json() };
}

// The limiter only protects real numbers (malformed requests never use a customer's allowance), so test numbers must be valid assigned mobile numbers.
// (The old generator "080" + 8 random digits produced unassigned ranges such as 0800... about one run in ten: a flaky test, not a limiter fault.)
const validPhone = () => `0803${randomUUID().replace(/\D/g, "").padEnd(7, "1").slice(0, 7)}`;

describe("rate limiter — Phase 10 development-only bypass", () => {
  it("still enforces the real limit in development when the bypass flag is unset (safe default)", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.RATE_LIMIT_DEV_BYPASS;
    const phone = validPhone();

    for (let attempt = 1; attempt <= 3; attempt++) {
      const { status } = await requestOtp(phone);
      expect(status, `attempt ${attempt} should be allowed`).toBe(200);
    }
    const fourth = await requestOtp(phone);
    expect(fourth.status).toBe(429);
  });

  it("bypasses the limit in development when RATE_LIMIT_DEV_BYPASS is exactly \"true\"", async () => {
    process.env.NODE_ENV = "development";
    process.env.RATE_LIMIT_DEV_BYPASS = "true";
    const phone = validPhone();

    // Well past the real max of 3 — every one of these must still succeed.
    for (let attempt = 1; attempt <= 8; attempt++) {
      const { status } = await requestOtp(phone);
      expect(status, `attempt ${attempt} should bypass the limit`).toBe(200);
    }
  });

  it("does NOT bypass when NODE_ENV=production, even with RATE_LIMIT_DEV_BYPASS=\"true\" — the one test that actually matters", async () => {
    process.env.NODE_ENV = "production";
    process.env.RATE_LIMIT_DEV_BYPASS = "true"; // deliberately misconfigured, exactly what must be refused
    const phone = validPhone();

    for (let attempt = 1; attempt <= 3; attempt++) {
      const { status } = await requestOtp(phone);
      expect(status, `attempt ${attempt} should still be allowed (under the real limit)`).toBe(200);
    }
    const fourth = await requestOtp(phone);
    expect(fourth.status, "the 4th request must still be blocked — production is never bypassable").toBe(429);
  });

  it("treats any value other than the exact string \"true\" as bypass-inactive", async () => {
    process.env.NODE_ENV = "development";
    process.env.RATE_LIMIT_DEV_BYPASS = "1"; // truthy-looking, but not the exact required string
    const phone = validPhone();

    for (let attempt = 1; attempt <= 3; attempt++) {
      const { status } = await requestOtp(phone);
      expect(status).toBe(200);
    }
    const fourth = await requestOtp(phone);
    expect(fourth.status).toBe(429);
  });
});
