import { describe, it, expect } from "vitest";
import { mapEventToNotification } from "../../src/lib/notificationEventMapping";
import { NOTIFICATION_TEMPLATES } from "../../src/lib/notificationTemplates";

// DAY 101, F-TL-4 (read-only evidence, no template is changed): the events the outward-payments resolver emits, in the exact shape it emits them (lib/outwardPayments.ts reverseFailed / finishSuccess), map to the existing frozen
// templates with the variables they need, and the customer wording matches the financial event. Also pins the gap: the contradiction states (held after a refund, success on a refunded payment, an escalated unknown outcome) have NO customer event,
// so a customer is never told a payment succeeded when it was refunded or is unresolved.
const render = (id: string, vars: Record<string, string>) => NOTIFICATION_TEMPLATES[id].copy.replace(/\{(\w+)\}/g, (_m, k) => vars[k] ?? `{${k}}`);
const ev = (event_type: string, payload: Record<string, unknown>, amount: number) => ({ id: "e1", event_type, aggregate_id: "11111111-1111-4111-8111-111111111111", aggregate_type: "user", payload, amount, transaction_id: "t1", created_at: new Date().toISOString() }) as never;

describe("what a customer is told for each outcome of an outward payment", () => {
  it("a refunded withdrawal (withdrawal_reversed as the resolver emits it) says the money is back in the wallet, with the amount filled in", async () => {
    const m = await mapEventToNotification(ev("withdrawal_reversed", { transactionId: "t1", reversalId: "r1", amount: 5000, reason: "provider_failure_confirmed" }, 5000));
    expect(m?.canonicalEventId).toBe("MM-07"); expect(Object.keys(m!.templateVariables)).toEqual(["amount"]);
    const text = render("MM-07", m!.templateVariables as Record<string, string>);
    expect(text).toMatch(/put it straight back in your wallet/); expect(text).not.toMatch(/\{/); expect(text).not.toMatch(/on its way|sent|success|completed/i);
  });

  it("a refunded bill, airtime or data payment (utility_reversed) names the biller and says the money is back", async () => {
    const m = await mapEventToNotification(ev("utility_reversed", { biller_name: "MTN airtime" }, 500));
    expect(m?.canonicalEventId).toBe("MM-12"); expect(m!.templateVariables).toMatchObject({ biller_name: "MTN airtime" });
    const text = render("MM-12", m!.templateVariables as Record<string, string>);
    expect(text).toMatch(/is back in your wallet/); expect(text).not.toMatch(/\{/); expect(text).not.toMatch(/paid|sorted|sent/i);
  });

  it("a confirmed withdrawal says it is on its way (it succeeded at the provider); it is only emitted by the success path, never by a held or refunded payment", async () => {
    const m = await mapEventToNotification(ev("withdrawal_completed", { transactionId: "t1", amount: 5000 }, 5000));
    expect(m?.canonicalEventId).toBe("MM-06"); expect(render("MM-06", m!.templateVariables as Record<string, string>)).toMatch(/on its way/);
  });

  it("the contradiction states have NO customer notification event: a payment held after a refund, a success after a refund, an escalated unknown outcome and an uncollected fee never produce a customer message (so none can claim success)", async () => {
    for (const t of ["outward_payment_success_after_reversal", "outward_payment_unverified_escalated", "outward_fee_not_collected", "outward_fee_uncollectable"]) {
      expect(await mapEventToNotification(ev(t, {}, 5000))).toBeNull();
    }
  });

  it("the existing 'taking longer' templates (MM-08 withdrawal, MM-13 bill) say the money is safe or the team is on it: accurate for an UNRESOLVED payment, but NOT for one already refunded, which is why they must not be reused for the contradiction (decision DR-TL-4)", () => {
    expect(NOTIFICATION_TEMPLATES["MM-08"].copy).toMatch(/taking longer than usual/); expect(NOTIFICATION_TEMPLATES["MM-13"].copy).toMatch(/money is safe/);
  });
});
