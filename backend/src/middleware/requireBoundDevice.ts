import type { Request, Response, NextFunction } from "express";
import { supabase } from "../lib/supabase";
import { decodeSupabaseSessionId } from "../lib/deviceTracking";
import { getBoundDevice, hasEverBoundDevice } from "../lib/deviceBinding";

// CBN one-device-at-a-time: on every money-movement route (chained AFTER
// authMiddleware, next to blockDuringMaintenance), the request's session must
// belong to the user's currently bound device.
//
// Fails CLOSED once a user has a bound device — a missing session row, a
// session on a different device, a revoked session, or a lookup error all
// block. Users who have NEVER been bound (accounts that predate this feature
// and haven't opened the updated app yet) pass through unchanged, so nothing
// existing breaks on deploy; they bind silently on their next app launch. A user
// who has been bound but currently has no bound device (device removed) is NOT
// in that group — see hasEverBoundDevice.
export async function requireBoundDevice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const bound = await getBoundDevice(req.userId);
    if (!bound) {
      // Pre-feature behaviour applies ONLY to an account that has never had a
      // device activated. An account that has been bound but has no bound device
      // right now (its device was removed) must NOT fall back to bearer-only
      // money movement: it stays blocked until it is re-bound through the OTP
      // sign-in.
      if (await hasEverBoundDevice(req.userId)) {
        res.status(403).json({
          error: "This device isn't verified for your account. Please sign in again on this device to continue.",
          code: "DEVICE_NOT_VERIFIED",
        });
        return;
      }
      next();
      return;
    }

    const token = req.headers.authorization?.replace("Bearer ", "");
    const sessionId = token ? decodeSupabaseSessionId(token) : null;

    let authorized = false;
    if (sessionId) {
      const { data: row, error } = await supabase
        .from("sessions")
        .select("user_id, device_id, is_active")
        .eq("session_id", sessionId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      authorized = !!row && row.user_id === req.userId && row.is_active === true && row.device_id === bound.device_id;
    }

    if (!authorized) {
      res.status(403).json({
        error: "This device isn't verified for your account. Please sign in again on this device to continue.",
        code: "DEVICE_NOT_VERIFIED",
      });
      return;
    }

    next();
  } catch (err) {
    console.error("[DEVICE_BINDING] bound-device check failed — blocking:", (err as Error).message);
    res.status(503).json({ error: "We couldn't verify your device right now. Please try again in a moment." });
  }
}
