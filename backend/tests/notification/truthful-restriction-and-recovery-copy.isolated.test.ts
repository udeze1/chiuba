import { describe, it, expect } from "vitest";
import { NOTIFICATION_TEMPLATES } from "../../src/lib/notificationTemplates";
import { RECOVERY_COPY, FORGOT_PIN_COPY } from "../../src/lib/recoveryNotifications";

// W37 (founder-approved): customer messages must not promise review, verification or walk-through steps that are not implemented, must not promise an outcome ("not permanent", "nothing is wrong"), and must not reveal why an account is restricted (a sanctions match must never be tipped off).
// Evidence: source text only. Counsel has NOT yet confirmed the wording (FG-10, FAD-09); this is the truthful interim wording.
const PROMISES = [/walk you through/i, /isn.t permanent/i, /not permanent/i, /one more quick check/i, /nothing is wrong/i, /it only takes a minute/i, /our team will review/i, /we.ll review/i, /sanction/i, /watchlist/i, /fraud/i, /\baml\b/i];
describe("restriction and recovery customer messages", () => {
  it.each(["SR-18", "SR-19"])("%s promises no unimplemented step or outcome, does not say why, and tells the customer to contact support", (id) => {
    const copy = NOTIFICATION_TEMPLATES[id].copy; for (const re of PROMISES) expect(copy, `${id} ${re}`).not.toMatch(re); expect(copy).toMatch(/contact Chiuba support/); expect(NOTIFICATION_TEMPLATES[id].variables).toEqual([]);
  });
  it("the recovery acknowledgement no longer promises a team review; the real in-app steps and every other recovery message are unchanged", () => {
    const ack = RECOVERY_COPY["request_ack:requester_sms"]; for (const re of PROMISES) expect(ack).not.toMatch(re); expect(ack).toMatch(/contact Chiuba support/); expect(ack).toMatch(/account is unchanged/);
    expect(RECOVERY_COPY["approved:requester_sms"]).toMatch(/Check my request/); expect(Object.keys(RECOVERY_COPY)).toHaveLength(10); expect(Object.keys(FORGOT_PIN_COPY)).toHaveLength(6);
  });
  it("SR-17 (sign in again), the only other message of the group, is untouched", () => { expect(NOTIFICATION_TEMPLATES["SR-17"].copy).toBe("For your safety, please sign in again to continue."); });
  it("no message in either recovery table promises a team review", () => { for (const c of [...Object.values(RECOVERY_COPY), ...Object.values(FORGOT_PIN_COPY)]) expect(c).not.toMatch(/our team will review|we.ll review/i); });
});
