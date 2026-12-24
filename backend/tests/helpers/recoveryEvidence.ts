import { APPROVED_CONTACT_CHANNELS } from "../../src/lib/recoveryPolicy";

// TEST SEAM ONLY. No separate contact channel is accepted in the product (APPROVED_CONTACT_CHANNELS is empty), so nothing can be approved there. Tests that exercise what happens AFTER a
// properly verified approval add this stand-in channel and give the case the evidence the policy requires. It proves the mechanics, not that such a channel exists.
export const TEST_CHANNEL = "test_only_channel";
export const acceptTestChannel = (): void => { if (!APPROVED_CONTACT_CHANNELS.includes(TEST_CHANNEL)) APPROVED_CONTACT_CHANNELS.push(TEST_CHANNEL); };
export const withdrawTestChannel = (): void => { const i = APPROVED_CONTACT_CHANNELS.indexOf(TEST_CHANNEL); if (i >= 0) APPROVED_CONTACT_CHANNELS.splice(i, 1); };

export const evidenceFor = (deviceId: string) => ({
  identityMethod: "in_person_original_id", identityNotes: "Original identity document sighted and compared with the person",
  contactChannel: TEST_CHANNEL, contactNotes: "Customer confirmed starting this request on the stand-in channel",
  contactedAt: new Date(Date.now() - 1000).toISOString(), receivingDeviceId: deviceId,
});

/** Give a seeded case the identified phone, opening time and evidence that an approval made under the policy would carry. */
export function verifiedUnderPolicy(row: Record<string, unknown>, deviceId: string): void {
  acceptTestChannel();
  row.device_id = deviceId;
  row.opened_at ??= new Date(Date.now() - 60_000).toISOString();
  row.checks = { ...(row.checks as object | undefined), policy_evidence: evidenceFor(deviceId) };
}
