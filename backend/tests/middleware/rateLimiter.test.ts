import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { livenessLimiter } from "../../src/middleware/rateLimiter";

// ── Focused unit test: livenessLimiter (backend/src/middleware/rateLimiter.ts) ──
//
// Scope, deliberately narrow: this pins down the rate-limiting *policy* for
// POST /auth/verify-liveness — 5 requests/15min per user, a 429 on the 6th,
// independent budgets per user, and a transparent pass-through when under
// the limit. It does NOT exercise authMiddleware, Supabase, the KYC
// provider, or the real /auth/verify-liveness route body — those are the
// live integration suite's job elsewhere. This file imports the real,
// unmodified `livenessLimiter` export and nothing else from that route's
// dependency chain, so it never touches a database.
//
// No supertest (not an existing dependency — kept out to avoid adding one
// for a single test file). Instead: a real Express app + a real Node HTTP
// server on an ephemeral port, driven with the platform `fetch`. That
// exercises the exact same res.setHeader/res.status/res.send calls
// express-rate-limit's real middleware makes — nothing about the
// request/response side is mocked.
//
// Time control: read node_modules/express-rate-limit/dist/index.cjs
// (MemoryStore) directly to confirm this before relying on it — window
// expiry is enforced purely via `Date.now()` comparisons inside
// `increment()`; the only timer in the store (`setInterval`, `.unref()`'d)
// is an idle-cleanup optimization, irrelevant to enforcement correctness.
// So only `Date` is faked here (`vi.useFakeTimers({ toFake: ["Date"] })`)
// for the reset test — real timers and real networking stay untouched, so
// the actual HTTP round trips below still resolve normally. This lets the
// test drive the REAL configured windowMs (15 * 60 * 1000, unmodified)
// instead of standing up a separate short-window limiter instance, per
// instruction to test the actual configuration as closely as practical.

function buildApp() {
  const app = express();
  // Stand-in for authMiddleware: sets req.userId from a test header instead
  // of verifying a real Supabase JWT — this is the one deliberate
  // substitution, and it's for auth, not for the limiter under test.
  app.use((req, res, next) => {
    req.userId = (req.header("x-test-user") as string) ?? "";
    next();
  });
  app.post("/test-liveness", livenessLimiter, (req, res) => {
    // Mirrors the real /auth/verify-liveness handler's two real response
    // shapes (backend/src/routes/auth.ts), selected by a test-only header,
    // so requirement 5 can confirm the limiter passes both through
    // unchanged when a request is allowed.
    if (req.header("x-simulate") === "failure") {
      res.status(422).json({ error: "We couldn't verify your selfie. Please try again in good lighting, facing the camera directly." });
      return;
    }
    res.status(200).json({ success: true, message: "Identity verification complete" });
  });
  return app;
}

let server: ReturnType<express.Express["listen"]>;
let baseUrl: string;

beforeEach(async () => {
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
  // Safety net: if a test enabled fake timers and failed before its own
  // cleanup ran, don't let that leak into the next test in this file.
  vi.useRealTimers();
});

async function hitLiveness(userId: string, simulate: "success" | "failure" = "success") {
  const res = await fetch(`${baseUrl}/test-liveness`, {
    method: "POST",
    headers: { "x-test-user": userId, "x-simulate": simulate },
  });
  const body = await res.json();
  return { status: res.status, body };
}

describe("livenessLimiter", () => {
  it("allows attempts 1–5 and returns 429 on attempt 6", async () => {
    const userId = `test-user-${randomUUID()}`;

    for (let attempt = 1; attempt <= 5; attempt++) {
      const { status, body } = await hitLiveness(userId);
      expect(status, `attempt ${attempt} should be allowed`).toBe(200);
      expect(body).toEqual({ success: true, message: "Identity verification complete" });
    }

    const sixth = await hitLiveness(userId);
    expect(sixth.status).toBe(429);
    expect(sixth.body).toEqual({ error: "Too many verification attempts. Please try again in 15 minutes, or contact support if this continues." });

    livenessLimiter.resetKey(userId);
  });

  it("resets the window after it elapses, using the real configured windowMs", async () => {
    const userId = `test-user-${randomUUID()}`;
    const REAL_WINDOW_MS = 15 * 60 * 1000; // must match rateLimiter.ts's livenessLimiter config exactly

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (let attempt = 1; attempt <= 5; attempt++) {
        const { status } = await hitLiveness(userId);
        expect(status, `attempt ${attempt} should be allowed`).toBe(200);
      }
      const sixth = await hitLiveness(userId);
      expect(sixth.status).toBe(429);

      // Jump time forward by exactly the real window (+1ms) — instant under
      // fake timers, no real 15-minute wait.
      vi.setSystemTime(new Date(Date.now() + REAL_WINDOW_MS + 1));

      const afterReset = await hitLiveness(userId);
      expect(afterReset.status).toBe(200);
      expect(afterReset.body).toEqual({ success: true, message: "Identity verification complete" });
    } finally {
      vi.useRealTimers();
      livenessLimiter.resetKey(userId);
    }
  });

  it("limits different users independently", async () => {
    const userA = `test-user-${randomUUID()}`;
    const userB = `test-user-${randomUUID()}`;

    for (let attempt = 1; attempt <= 5; attempt++) {
      const { status } = await hitLiveness(userA);
      expect(status).toBe(200);
    }
    const sixthForA = await hitLiveness(userA);
    expect(sixthForA.status).toBe(429);

    // User B has made zero requests so far — must be unaffected by A's usage.
    const firstForB = await hitLiveness(userB);
    expect(firstForB.status).toBe(200);
    expect(firstForB.body).toEqual({ success: true, message: "Identity verification complete" });

    livenessLimiter.resetKey(userA);
    livenessLimiter.resetKey(userB);
  });

  it("does not alter the existing liveness success/failure response when under the limit", async () => {
    const successUser = `test-user-${randomUUID()}`;
    const failureUser = `test-user-${randomUUID()}`;

    const success = await hitLiveness(successUser, "success");
    expect(success.status).toBe(200);
    expect(success.body).toEqual({ success: true, message: "Identity verification complete" });

    const failure = await hitLiveness(failureUser, "failure");
    expect(failure.status).toBe(422);
    expect(failure.body).toEqual({ error: "We couldn't verify your selfie. Please try again in good lighting, facing the camera directly." });

    livenessLimiter.resetKey(successUser);
    livenessLimiter.resetKey(failureUser);
  });
});
