import type { Request, Response, NextFunction } from "express";
import { supabase } from "../lib/supabase";
import { decodeSupabaseSessionId } from "../lib/deviceTracking";
import { getBoundDevice } from "../lib/deviceBinding";

// CBN one-device-at-a-time: on every money-movement route (chained AFTER
// authMiddleware, next to blockDuringMaintenance), the request's session must
// belong to the user's currently bound device.
//
// Fails CLOSED: no bound device (never bound, or removed), a missing session
// row, a session on a different device, a revoked session, or a lookup error all
// block. FG-33 (2026-12-03) removed the old pass-through for accounts that had
// never been bound: such an account binds first (POST /auth/device/bind, or a
// phone-code sign-in) and then retries.
export async function requireBoundDevice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const bound = await getBoundDevice(req.userId);
    if (!bound) {
      res.status(403).json({
        error: "This device isn't verified for your account. Please sign in again on this device to continue.",
        code: "DEVICE_NOT_VERIFIED",
      });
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
