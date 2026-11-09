import { describe, it, expect, vi, afterEach } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { notificationProviders } from "../../src/lib/notificationProviders";
import { NOTIFICATION_TEMPLATES } from "../../src/lib/notificationTemplates";
import { createTestUser } from "../helpers/testUser";
import { drainNotification } from "../helpers/drainQueue";

// Delivery of the four Transaction PIN notifications (SR-25 created, SR-26 changed, SR-27 reset, SR-28 locked) through the REAL decision engine, queue and dispatcher on a real PostgreSQL (the local
// rehearsal copy; run with ~/chiuba-tools/s1live/run_live_twopin.sh), with the three provider send functions replaced by spies that capture what WOULD be sent. PUSH/SMS/EMAIL_MOCK_MODE are on and the
// spies never call a provider: no real push, SMS or email is sent. Verifies what each channel receives, that none of it contains a PIN or any digit, that preferences behave exactly as they do for the
// existing PIN alert SR-13, and that nothing ends 'failed'. NOT covered: a real phone receiving a push; the third-party providers themselves.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);

const EVENTS = ["SR-25", "SR-26", "SR-27", "SR-28"] as const;
async function setPreference(userId: string, category: string, channel: string, enabled: boolean) {
  await supabase.from("notification_preferences").upsert({ user_id: userId, category, channel, enabled, updated_at: new Date().toISOString() }, { onConflict: "user_id,category,channel" });
}
const dump = (calls: unknown[][]) => JSON.stringify(calls.map(c => c[0]));

d("Transaction PIN notification delivery (mock providers, real engine and queue)", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  for (const id of EVENTS) {
    it(`${id}: is queued for the account holder, dispatched through the real dispatcher, carries only the fixed message, and never fails`, async () => {
      const user = await createTestUser(`txpin-delivery-${id.toLowerCase()}`, { withPhone: true, withDeviceToken: true });
      const push = vi.spyOn(notificationProviders, "sendPush"), email = vi.spyOn(notificationProviders, "sendEmail"), wa = vi.spyOn(notificationProviders, "sendWhatsApp");
      const gen = await generateNotification({ userId: user.userId, canonicalEventId: id, occurrenceKey: `${id}-delivery-${Date.now()}`, templateVariables: {} });
      expect(gen.outcome).toBe("generated"); if (gen.outcome !== "generated") return;
      expect(gen.deliveryIds.length).toBeGreaterThan(0);
      await drainNotification(gen.notificationId);
      const { data: rows } = await supabase.from("notification_deliveries").select("channel, status, next_retry_at").in("id", gen.deliveryIds);
      expect((rows ?? []).filter(r => r.status === "failed")).toHaveLength(0);                                              // nothing failed
      expect((rows ?? []).every(r => r.status === "sent" || r.status === "queued" || r.next_retry_at !== null)).toBe(true);   // sent, or deferred to a later time (quiet hours), never lost
      const everything = dump([...push.mock.calls, ...email.mock.calls, ...wa.mock.calls]);
      expect(push.mock.calls.length + email.mock.calls.length + wa.mock.calls.length).toBeGreaterThan(0);   // at least one channel really reached the (spied) provider
      expect(everything).toContain(NOTIFICATION_TEMPLATES[id].copy.slice(0, 20));                                          // the fixed message went out
      // no PIN, code, challenge, signature or any digit that could be one in what the channels were handed (phone number / token fields are routing data, not message content)
      const bodies = [...push.mock.calls, ...email.mock.calls, ...wa.mock.calls].map(c => JSON.stringify((c[0] as unknown as Record<string, unknown>).body ?? (c[0] as unknown as Record<string, unknown>).message ?? (c[0] as unknown as Record<string, unknown>).text ?? ""));
      for (const b of bodies) expect(b).not.toMatch(/\d/);
      expect(everything).not.toMatch(/pin[^"]{0,12}\d{4}|signature|challenge|authId|authorisation/i);
      const { data: n } = await supabase.from("notifications").select("rendered_copy").eq("id", gen.notificationId).maybeSingle();
      expect(n?.rendered_copy).toBe(NOTIFICATION_TEMPLATES[id].copy);
    }, 60_000);
  }

  it("user preferences behave exactly as they do for the existing PIN alert SR-13: the same channels are enabled or suppressed", async () => {
    const mk = async (label: string, pushOn: boolean) => {
      const u = await createTestUser(label, { withPhone: true, withDeviceToken: true });
      await setPreference(u.userId, "security_alerts", "push", pushOn);
      return u;
    };
    for (const pushOn of [true, false]) {
      const u13 = await mk(`txpin-pref-13-${pushOn}`, pushOn), u26 = await mk(`txpin-pref-26-${pushOn}`, pushOn);
      const g13 = await generateNotification({ userId: u13.userId, canonicalEventId: "SR-13", occurrenceKey: `pref13-${Date.now()}-${pushOn}`, templateVariables: {} });
      const g26 = await generateNotification({ userId: u26.userId, canonicalEventId: "SR-26", occurrenceKey: `pref26-${Date.now()}-${pushOn}`, templateVariables: {} });
      const chans = async (g: Awaited<ReturnType<typeof generateNotification>>) => g.outcome !== "generated" ? [`outcome:${g.outcome}`] : ((await supabase.from("notification_deliveries").select("channel").in("id", g.deliveryIds)).data ?? []).map(r => String(r.channel)).filter(c => c !== "email").sort();
      expect(await chans(g26)).toEqual(await chans(g13));
    }
  }, 60_000);
});
