import { describe, it, expect, vi } from "vitest";
import type { Request, Response } from "express";
import { supabase, createAuthClient } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { authMiddleware } from "../../src/middleware/auth";
import { trackLoginDeviceAndSession, decodeSupabaseSessionId } from "../../src/lib/deviceTracking";

// Final Two-Blocker Closure, item 2 — session/device revocation enforcement.
// Real Supabase, no mocking of auth itself: a genuine signInWithPassword()
// call produces a real JWT with a real session_id claim, and authMiddleware
// is exercised directly (this app's test suite has no HTTP layer — same
// convention deviceTracking.ts's own comment already establishes).

async function realLogin(email: string): Promise<{ accessToken: string; sessionId: string }> {
  const { data, error } = await createAuthClient().auth.signInWithPassword({ email, password: "TestPass123!" });
  if (error || !data.session) throw new Error(`Test login failed: ${error?.message}`);
  const sessionId = decodeSupabaseSessionId(data.session.access_token);
  if (!sessionId) throw new Error("Test login: could not decode session_id from a real Supabase token");
  return { accessToken: data.session.access_token, sessionId };
}

function fakeReqRes(token: string | null): { req: Request; res: Response; next: ReturnType<typeof vi.fn>; statusMock: ReturnType<typeof vi.fn>; jsonMock: ReturnType<typeof vi.fn> } {
  const jsonMock = vi.fn();
  const statusMock = vi.fn(() => ({ json: jsonMock }));
  const req = { headers: { authorization: token ? `Bearer ${token}` : undefined } } as unknown as Request;
  const res = { status: statusMock } as unknown as Response;
  const next = vi.fn();
  return { req, res, next, statusMock, jsonMock };
}

describe("Session / device revocation enforcement", () => {
  it("allows a request through an active (non-revoked) session — normal login behavior", async () => {
    const user = await createTestUser(`sessrev-active-${Date.now()}`);
    const { accessToken, sessionId } = await realLogin(user.email);

    // Same call the real POST /login route makes — this is what actually
    // correlates the session row with the real JWT's session_id.
    await trackLoginDeviceAndSession({ userId: user.userId, ip: "105.112.4.1", sessionId });

    const { data: sessionRow } = await supabase.from("sessions").select("session_id, is_active").eq("session_id", sessionId).maybeSingle();
    expect(sessionRow).toBeTruthy();
    expect(sessionRow!.is_active).toBe(true);

    const { req, res, next } = fakeReqRes(accessToken);
    await authMiddleware(req, res, () => next());

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.userId).toBe(user.userId);
  });

  it("rejects an otherwise-valid JWT once its correlated session is revoked", async () => {
    const user = await createTestUser(`sessrev-revoked-${Date.now()}`);
    const { accessToken, sessionId } = await realLogin(user.email);
    await trackLoginDeviceAndSession({ userId: user.userId, ip: "105.112.4.2", sessionId });

    // Same mechanism DELETE /auth/devices/:deviceId already uses (removeDevice()
    // in deviceTracking.ts) — set is_active=false on the session row directly.
    await supabase.from("sessions").update({ is_active: false }).eq("session_id", sessionId);

    const { req, res, next, statusMock, jsonMock } = fakeReqRes(accessToken);
    await authMiddleware(req, res, () => next());

    expect(next).not.toHaveBeenCalled();
    expect(statusMock).toHaveBeenCalledWith(401);
    expect(jsonMock).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringMatching(/revoked/i) }));
  });

  it("fails open — a valid token whose session has no correlated sessions row is still allowed (pre-fix logins, tracking skipped)", async () => {
    const user = await createTestUser(`sessrev-nocorr-${Date.now()}`);
    const { accessToken } = await realLogin(user.email);
    // Deliberately never calling trackLoginDeviceAndSession — simulates a
    // login that predates this change, or one where device-tracking's own
    // insert failed/was skipped (it's fire-and-forget in the real route).

    const { req, res, next } = fakeReqRes(accessToken);
    await authMiddleware(req, res, () => next());

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.userId).toBe(user.userId);
  });

  it("still rejects a genuinely invalid/garbage token exactly as before (token validity unchanged)", async () => {
    const { req, res, next, statusMock, jsonMock } = fakeReqRes("not-a-real-jwt-at-all");
    await authMiddleware(req, res, () => next());

    expect(next).not.toHaveBeenCalled();
    expect(statusMock).toHaveBeenCalledWith(401);
    expect(jsonMock).toHaveBeenCalledWith(expect.objectContaining({ error: "Invalid or expired token" }));
  });

  it("rejects a request with no token at all, same as before", async () => {
    const { req, res, next, statusMock, jsonMock } = fakeReqRes(null);
    await authMiddleware(req, res, () => next());

    expect(next).not.toHaveBeenCalled();
    expect(statusMock).toHaveBeenCalledWith(401);
    expect(jsonMock).toHaveBeenCalledWith(expect.objectContaining({ error: "Missing authorization token" }));
  });

  it("a session_id survives a real token refresh — a refreshed access token still correlates to the same (or a still-valid) session", async () => {
    const user = await createTestUser(`sessrev-refresh-${Date.now()}`);
    const client = createAuthClient();
    const { data: loginData, error: loginError } = await client.auth.signInWithPassword({ email: user.email, password: "TestPass123!" });
    if (loginError || !loginData.session) throw new Error(`Test login failed: ${loginError?.message}`);
    const originalSessionId = decodeSupabaseSessionId(loginData.session.access_token);
    await trackLoginDeviceAndSession({ userId: user.userId, ip: "105.112.4.3", sessionId: originalSessionId });

    const { data: refreshData, error: refreshError } = await client.auth.refreshSession({ refresh_token: loginData.session.refresh_token });
    if (refreshError || !refreshData.session) throw new Error(`Test refresh failed: ${refreshError?.message}`);
    const refreshedSessionId = decodeSupabaseSessionId(refreshData.session.access_token);

    expect(refreshedSessionId).toBe(originalSessionId);

    // The refreshed token must still pass authMiddleware against the same
    // tracked session row — proves revocation enforcement survives a normal
    // token refresh, not just the original login token.
    const { req, res, next } = fakeReqRes(refreshData.session.access_token);
    await authMiddleware(req, res, () => next());
    expect(next).toHaveBeenCalledTimes(1);

    // And revoking that same session still blocks the refreshed token too.
    await supabase.from("sessions").update({ is_active: false }).eq("session_id", refreshedSessionId!);
    const { req: req2, res: res2, next: next2, statusMock } = fakeReqRes(refreshData.session.access_token);
    await authMiddleware(req2, res2, () => next2());
    expect(next2).not.toHaveBeenCalled();
    expect(statusMock).toHaveBeenCalledWith(401);
  });
});
