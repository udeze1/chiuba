import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { geoLocationProvider } from "./geoLocation";

// Final Two-Blocker Closure, item 2 — session/device revocation enforcement.
// Supabase's own access-token JWT carries a `session_id` claim (GoTrue's
// internal session identifier, confirmed live by decoding a real token —
// distinct from `sub`, which is the user id). This was never read anywhere
// in the app before: `sessions.session_id` (the public.sessions row's own
// primary key) has always been left to its column default, a random uuid
// with no relationship to the real Supabase session at all — the exact
// reason per-session revocation could never actually work. No signature
// verification needed here: authMiddleware already verifies the token via
// supabase.auth.getUser() before this claim is ever trusted for anything.
export function decodeSupabaseSessionId(accessToken: string): string | null {
  try {
    const payloadSegment = accessToken.split(".")[1];
    if (!payloadSegment) return null;
    const payload = JSON.parse(Buffer.from(payloadSegment, "base64url").toString("utf8"));
    return typeof payload.session_id === "string" ? payload.session_id : null;
  } catch {
    return null;
  }
}

// ── Roadmap continuation, Feature 2 of 9 — SR-09/SR-11/SR-12/SR-16 ──────────
//
// `devices`/`sessions` were pre-provisioned (see
// 20260823_devices_sessions_hardening.sql) but never wired to any code. This
// is the one real call site: auth.ts's POST /login, after a successful
// signInWithPassword. Kept as a lib function (not inline in the route) so it
// can be exercised directly by tests the same way every other roadmap
// feature's real logic has been — this app's test suite has no HTTP layer.

export type TrackLoginParams = {
  userId: string;
  ip: string | null;
  deviceFingerprint?: string;
  deviceType?: "ios" | "android";
  osVersion?: string;
  sessionExpiresAt?: string | null;
  // The real Supabase JWT session_id (see decodeSupabaseSessionId above).
  // Optional — existing direct callers (tests) that don't pass one keep
  // getting the column's random-uuid default exactly as before; only the
  // real POST /login route provides it going forward.
  sessionId?: string | null;
};

export async function trackLoginDeviceAndSession(params: TrackLoginParams): Promise<void> {
  const { userId, ip, deviceFingerprint, deviceType, osVersion, sessionExpiresAt, sessionId } = params;

  let deviceId: string | null = null;
  let isNewDevice = false;

  // No fingerprint sent (older client, or not yet wired on the frontend) —
  // device tracking simply doesn't apply to this login, same as
  // withPhone:false skipping SMS elsewhere. Never blocks login either way.
  if (deviceFingerprint) {
    const { data: existingDevice } = await supabase
      .from("devices")
      .select("device_id")
      .eq("user_id", userId)
      .eq("device_fingerprint", deviceFingerprint)
      .maybeSingle();

    if (existingDevice) {
      deviceId = existingDevice.device_id;
      await supabase.from("devices").update({ last_seen: new Date().toISOString() }).eq("device_id", deviceId);
    } else {
      isNewDevice = true;
      const { data: newDevice, error } = await supabase
        .from("devices")
        .insert({
          user_id: userId,
          device_fingerprint: deviceFingerprint,
          device_type: deviceType ?? null,
          os_version: osVersion ?? null,
          trusted: true, // a device that just completed a real password login is, by definition, recognized from here on
        })
        .select("device_id")
        .single();
      if (!error) deviceId = newDevice.device_id;
    }
  }

  const { location } = ip ? await geoLocationProvider.resolve(ip) : { location: null };

  // Compare against the most recent PRIOR session (before this one is
  // inserted) — same "only fire on the actual crossing" discipline as
  // GS-14/IG-08/IG-05. A brand-new user's first-ever login has no prior
  // session to compare against, so it never fires — there's no baseline yet,
  // not a "new" location relative to nothing.
  const { data: priorSession } = await supabase
    .from("sessions")
    .select("location")
    .eq("user_id", userId)
    .order("login_time", { ascending: false })
    .limit(1)
    .maybeSingle();

  const isNewLocation = !!location && !!priorSession?.location && priorSession.location !== location;

  await supabase.from("sessions").insert({
    ...(sessionId ? { session_id: sessionId } : {}),
    user_id: userId,
    device_id: deviceId,
    ip_address: ip,
    location,
    expiry_time: sessionExpiresAt ?? null,
    is_active: true,
  });

  if (isNewDevice) {
    await Promise.all([
      emitEvent({ eventType: "device_registered", aggregateId: userId, aggregateType: "user", payload: {}, source: "auth" }),
      emitEvent({ eventType: "new_device_login", aggregateId: userId, aggregateType: "user", payload: {}, source: "auth" }),
    ]);
  }

  if (isNewLocation) {
    await emitEvent({
      eventType: "login_new_location",
      aggregateId: userId,
      aggregateType: "user",
      payload: { location },
      source: "auth",
    });
  }
}

// DELETE /auth/devices/:deviceId's real logic. Marks the device's own
// sessions inactive as a bookkeeping fact (an accurate audit record of "this
// device's sessions ended when it was removed") — this does not, on its
// own, invalidate that device's still-live Supabase JWT; enforcing
// is_active at the authMiddleware layer (real per-request session kill) is
// a separate, larger change, tracked in docs/RECOMMENDATIONS.md rather than
// folded in here.
export async function removeDevice(userId: string, deviceId: string): Promise<{ success: boolean; error?: string }> {
  const { data: device } = await supabase
    .from("devices")
    .select("device_id, is_bound")
    .eq("device_id", deviceId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!device) {
    return { success: false, error: "Device not found" };
  }

  if (device.is_bound) {
    // CBN device binding: the bound device's row is never hard-deleted. Its
    // activated_at is the permanent record that this user has been bound
    // before — if the row vanished, the next binding would look like a first
    // one (no OTP-gated replacement, no 24h cap), which is exactly the loophole
    // "remove my device, then bind another" would open. Unbind instead: end its
    // sessions and clear the flag, keeping the row as history.
    await supabase.from("sessions").update({ is_active: false }).eq("device_id", deviceId);
    const { error: unbindError } = await supabase
      .from("devices")
      .update({ is_bound: false, unbound_at: new Date().toISOString() })
      .eq("device_id", deviceId);
    if (unbindError) return { success: false, error: unbindError.message };

    await emitEvent({ eventType: "device_removed", aggregateId: userId, aggregateType: "user", payload: {}, source: "auth" });
    return { success: true };
  }

  // sessions.device_id -> devices.device_id has no ON DELETE action (plain
  // NO ACTION, not CASCADE/SET NULL) — a session row referencing this device
  // would block the DELETE below outright. Null the link (never delete the
  // session row itself; ip/location/login_time stay as the real historical
  // record, just no longer tied to a specific now-gone device) before
  // removing the device.
  await supabase.from("sessions").update({ is_active: false, device_id: null }).eq("device_id", deviceId);

  const { error } = await supabase.from("devices").delete().eq("device_id", deviceId);
  if (error) return { success: false, error: error.message };

  await emitEvent({
    eventType: "device_removed",
    aggregateId: userId,
    aggregateType: "user",
    payload: {},
    source: "auth",
  });

  return { success: true };
}
