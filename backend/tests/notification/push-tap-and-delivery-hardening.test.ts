import { describe, it, expect, afterEach, afterAll, beforeAll, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { processNotificationQueue } from "../../src/lib/notificationQueue";
import { notificationProviders } from "../../src/lib/notificationProviders";
import notificationRoutes, { resolveDeepLink } from "../../src/routes/notifications";
import { navTargetForDeepLink } from "../../../src/lib/pushDeepLink";
import { createTestUser, type TestUser } from "../helpers/testUser";

// The real notifications router, mounted behind a stub that stands in for
// authMiddleware (the caller's id comes from a header), against the real DB.
let server: Server;
let baseUrl: string;

async function call(userId: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-user": userId },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) as Record<string, unknown> | null };
}

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { userId: string }).userId = String(req.headers["x-test-user"]); next(); });
  app.use("/notifications", notificationRoutes as unknown as express.RequestHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => { server?.close(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("Tapped-push resolution: ownership and malformed input", () => {
  let owner: TestUser, stranger: TestUser, notificationId: string;

  beforeAll(async () => {
    owner = await createTestUser("tap-owner");
    stranger = await createTestUser("tap-stranger");
    const r = await generateNotification({
      userId: owner.userId, canonicalEventId: "MM-01",
      occurrenceKey: `tap-hardening-${Date.now()}`, templateVariables: { amount: "60" },
    });
    if (r.outcome !== "generated") throw new Error("fixture notification not generated");
    notificationId = r.notificationId;
  });

  it("the owner can resolve their own notification", async () => {
    const r = await call(owner.userId, "GET", `/notifications/${notificationId}/deep-link`);
    expect(r.status).toBe(200);
    expect(r.json?.success).toBe(true);
  });

  it("another user gets 404 — never the owner's target", async () => {
    const r = await call(stranger.userId, "GET", `/notifications/${notificationId}/deep-link`);
    expect(r.status).toBe(404);
  });

  it("another user cannot mark the owner's notification read", async () => {
    await call(stranger.userId, "POST", `/notifications/${notificationId}/read`);
    const { data } = await supabase.from("notifications").select("read_at").eq("id", notificationId).maybeSingle();
    expect(data?.read_at).toBeNull();
  });

  it("a malformed id fails safely with 404, not a 500", async () => {
    for (const bad of ["not-a-uuid", "123", "'; drop table notifications;--", "00000000-0000-0000-0000-00000000000Z"]) {
      expect((await call(owner.userId, "GET", `/notifications/${encodeURIComponent(bad)}/deep-link`)).status).toBe(404);
      expect((await call(owner.userId, "POST", `/notifications/${encodeURIComponent(bad)}/read`)).status).toBe(404);
    }
  });

  it("a well-formed id that does not exist is 404", async () => {
    expect((await call(owner.userId, "GET", "/notifications/00000000-0000-4000-8000-000000000000/deep-link")).status).toBe(404);
  });

  it("marking read is idempotent for the owner", async () => {
    const first = await call(owner.userId, "POST", `/notifications/${notificationId}/read`);
    const second = await call(owner.userId, "POST", `/notifications/${notificationId}/read`);
    expect(first.json?.alreadyRead).toBe(false);
    expect(second.json?.alreadyRead).toBe(true);
  });
});

describe("Security alerts cannot be switched off", () => {
  it("PATCH rejects disabling security_alerts and GET always reports it on", async () => {
    const u = await createTestUser("sec-pref");
    const patch = await call(u.userId, "PATCH", "/notifications/preferences", { category: "security_alerts", enabled: false });
    expect(patch.status).toBe(400);
    const { count } = await supabase.from("notification_preferences").select("user_id", { count: "exact", head: true })
      .eq("user_id", u.userId).eq("category", "security_alerts");
    expect(count).toBe(0);
    const get = await call(u.userId, "GET", "/notifications/preferences");
    expect((get.json?.preferences as Record<string, boolean>).security_alerts).toBe(true);
  });

  it("other categories can still be toggled", async () => {
    const u = await createTestUser("other-pref");
    expect((await call(u.userId, "PATCH", "/notifications/preferences", { category: "receipts", enabled: false })).status).toBe(200);
    const get = await call(u.userId, "GET", "/notifications/preferences");
    expect((get.json?.preferences as Record<string, boolean>).receipts).toBe(false);
  });
});

describe("Push goes to every active device", () => {
  it("sends once per active token, skips inactive ones, and counts as sent if any accepts", async () => {
    const u = await createTestUser("multi-device", { withDeviceToken: true });
    const tag = `${Date.now()}`;
    const t2 = `ExponentPushToken[zz-second-${tag}]`;
    const t3 = `ExponentPushToken[zz-inactive-${tag}]`;
    await supabase.from("device_tokens").insert([
      { user_id: u.userId, token: t2, platform: "android", active: true },
      { user_id: u.userId, token: t3, platform: "ios", active: false },
    ]);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-10T10:00:00.000Z")); // 11:00 WAT — outside quiet hours
    const spy = vi.spyOn(notificationProviders, "sendPush")
      .mockImplementation(async (p) => p.deviceToken === t2
        ? { success: false, providerReference: null, status: "failed", failedReason: "dead device" }
        : { success: true, providerReference: "ok", status: "sent", failedReason: null });

    const r = await generateNotification({
      userId: u.userId, canonicalEventId: "MM-01",
      occurrenceKey: `multi-device-${tag}`, templateVariables: { amount: "60" },
    });
    expect(r.outcome).toBe("generated");
    if (r.outcome !== "generated") return;

    // The shared test project can hold an older backlog; drain until this
    // test's own delivery has been picked up.
    for (let i = 0; i < 15; i++) {
      await processNotificationQueue(100);
      const { data: d } = await supabase.from("notification_deliveries").select("status").eq("id", r.deliveryIds[0]).maybeSingle();
      if (d?.status !== "queued") break;
    }

    const mine = spy.mock.calls.map((c) => c[0]).filter((p) => (p.data as { notificationId?: string })?.notificationId === r.notificationId);
    expect(mine).toHaveLength(2);                                   // two active tokens
    expect(mine.map((p) => p.deviceToken)).not.toContain(t3);       // never the inactive one
    expect(mine.every((p) => p.priority === "high")).toBe(true);    // MM-01 is High tier
    const { data } = await supabase.from("notification_deliveries").select("status").eq("id", r.deliveryIds[0]).maybeSingle();
    expect(data?.status).toBe("sent");                              // one device accepted
}, 180_000);
});

describe("Deep-link mapping", () => {
  it("backend resolver: security events open Security; group/ticket/KYC/money keep their targets", () => {
    expect(resolveDeepLink("SR-13", "user", "u1", null)).toEqual({ screen: "Security" });
    expect(resolveDeepLink("SR-11", null, null, null)).toEqual({ screen: "Security" });
    expect(resolveDeepLink("SC-02", "user", "u1", { ticketId: "t1" })).toEqual({ screen: "TicketDetail", params: { ticketId: "t1" } });
    expect(resolveDeepLink("GS-05", "group", "g1", null)).toEqual({ screen: "GroupDashboard", params: { groupId: "g1" } });
    expect(resolveDeepLink("GS-19", "group", "g1", null)).toEqual({ screen: "EmergencyFund", params: { groupId: "g1" } });
    expect(resolveDeepLink("MM-04", "user", "u1", null)).toEqual({ screen: "Activity", params: {} });
    expect(resolveDeepLink("IG-02", "user", "u1", null)).toEqual({ screen: "BvnNin" });
    expect(resolveDeepLink("RL-04", null, null, null)).toBeNull();
  });

  it("app mapper: every backend target maps to a screen; unknown/malformed fall back to the inbox", () => {
    expect(navTargetForDeepLink({ screen: "TicketDetail", params: { ticketId: "t1" } })).toEqual({ name: "TicketDetail", params: { ticketId: "t1" } });
    expect(navTargetForDeepLink({ screen: "GroupDashboard", params: { groupId: "g1" } })).toEqual({ name: "GroupDashboard", params: { groupId: "g1" } });
    expect(navTargetForDeepLink({ screen: "EmergencyFund", params: { groupId: "g1" } }).name).toBe("EmergencyFund");
    expect(navTargetForDeepLink({ screen: "Activity", params: {} }).name).toBe("MainTabs");
    expect(navTargetForDeepLink({ screen: "BvnNin" }).name).toBe("BvnNin");
    expect(navTargetForDeepLink({ screen: "Security" }).name).toBe("Security");
    for (const bad of [null, undefined, 42, "x", {}, { screen: "Nope" }, { screen: "TicketDetail" }, { screen: "TicketDetail", params: { ticketId: 5 } }, { screen: "GroupDashboard", params: {} }]) {
      expect(navTargetForDeepLink(bad).name).toBe("NotificationInbox");
    }
  });
});
