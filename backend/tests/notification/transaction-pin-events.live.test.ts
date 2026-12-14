import { describe, it, expect, beforeAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { emitEvent } from "../../src/lib/events";
import { mapEventToNotification } from "../../src/lib/notificationEventMapping";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { EVENT_REGISTRY } from "../../src/lib/eventRegistry";
import { NOTIFICATION_TEMPLATES } from "../../src/lib/notificationTemplates";
import { createTestUser, type TestUser } from "../helpers/testUser";

// Two-PIN phase, decision 5: the four Transaction PIN notifications (SR-25 created, SR-26 changed, SR-27 reset, SR-28 locked) through the ESTABLISHED notification system against a real PostgreSQL
// (the disposable local copy; run with ~/chiuba-tools/s1live/run_live_twopin.sh). Covers: the event bus accepts the new event types, the mapping, the registry/template entries, the decision
// engine's real generation path, and that no PIN or authentication material can appear in a payload or a rendered message. NOT covered here: actual push/SMS/email delivery (provider mocks)
// and a real phone. Refused anywhere but the local rehearsal stack.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);

const CASES = [
  { event: "transaction_pin_created", id: "SR-25", priority: "high" },
  { event: "transaction_pin_changed", id: "SR-26", priority: "critical" },
  { event: "transaction_pin_reset", id: "SR-27", priority: "critical" },
  { event: "transaction_pin_locked", id: "SR-28", priority: "critical" },
] as const;

d("Transaction PIN notifications (SR-25..SR-28)", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createTestUser("txpin-notif"); });

  it("are registered as customer-facing security alerts to the account holder, with a template that has no variables", () => {
    for (const c of CASES) {
      const def = EVENT_REGISTRY[c.id]; expect(def, c.id).toBeDefined();
      expect([def.isInternal, def.preferenceCategory, def.priority, def.recipient]).toEqual([false, "security_alerts", c.priority, "Account holder"]);
      const t = NOTIFICATION_TEMPLATES[c.id]; expect(t.variables).toEqual([]); expect(t.copy).not.toMatch(/[{}\d]/);          // no placeholders, no digits (so no PIN, code or number can be in the text)
      expect(t.copy).toMatch(/Transaction PIN/);
    }
  });

  for (const c of CASES) {
    it(`${c.event}: the event bus stores it with an empty payload, it maps to ${c.id}, and the real decision engine generates the customer message`, async () => {
      const ev = await emitEvent({ eventType: c.event, aggregateId: user.userId, aggregateType: "user", payload: {}, initiatedBy: user.userId, source: "auth" });
      const { data: row } = await supabase.from("events").select("event_type, payload, aggregate_id").eq("id", (ev as { id: string }).id).maybeSingle();
      expect([row?.event_type, row?.aggregate_id]).toEqual([c.event, user.userId]); expect(row?.payload).toEqual({});
      const mapped = await mapEventToNotification({ id: (ev as { id: string }).id, event_type: c.event, aggregate_id: user.userId, payload: {}, amount: null, initiated_by: user.userId });
      expect(mapped).toEqual({ userId: user.userId, canonicalEventId: c.id, templateVariables: {} });
      const gen = await generateNotification({ userId: user.userId, canonicalEventId: c.id, occurrenceKey: `${c.id}-${Date.now()}`, templateVariables: {} });
      expect(gen.outcome).toBe("generated");
      if (gen.outcome !== "generated") return;
      const { data: n } = await supabase.from("notifications").select("rendered_copy").eq("id", gen.notificationId).maybeSingle();
      expect(n?.rendered_copy).toBe(NOTIFICATION_TEMPLATES[c.id].copy);
    });
  }

  it("the same occurrence is generated once (a retried event does not notify twice)", async () => {
    const key = `SR-26-dup-${Date.now()}`;
    const a = await generateNotification({ userId: user.userId, canonicalEventId: "SR-26", occurrenceKey: key, templateVariables: {} });
    const b = await generateNotification({ userId: user.userId, canonicalEventId: "SR-26", occurrenceKey: key, templateVariables: {} });
    expect(a.outcome).toBe("generated"); expect(b.outcome).not.toBe("generated");
  });

  it("the old shared events are NOT used for the Transaction PIN any more (Login PIN alerts keep their own events and wording)", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    for (const f of ["transactionPin.ts", "transactionAuth.ts"]) {
      const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "routes", f), "utf8");
      expect(src).not.toMatch(/eventType:\s*"pin_(changed|locked)"/);
    }
  });
});
