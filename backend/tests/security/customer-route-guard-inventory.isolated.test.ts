import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// WS1 (FG-35, FG-40): a BASELINE ROUTE INVENTORY of the customer routers that move money or change group authority (groups, wallet, utilities), read from the SOURCE (no runtime). It pins, for every mutating route, which authorisation guards its registration carries,
// so a new or edited route cannot silently lose the server PIN, bound-phone, signature, recent-PIN or per-payment authorisation checks. The register (Group Savings Option 2; the approved sensitive-action rule; the two-PIN design) recommended exactly this test ("a baseline route inventory test").
// What it proves: the guard NAMES on each registration line. What it does not prove: that each guard behaves correctly (the guards have their own tests), that handlers do not bypass them, or anything on a real phone or database.
const root = path.resolve(__dirname, "../../src/routes");
type Entry = { guards: string[] };
const BASELINE: Record<string, Record<string, Entry>> = {
  "groups.ts": {
    "POST /create": { guards: ["requireRecoveryContact", "sensitiveActionGuards"] }, "POST /join": { guards: ["blockIfPublicJoiningDisabled", "requireRecoveryContact", "sensitiveActionGuards"] },
    "POST /contribute": { guards: ["auditMoneyMovement", "blockDuringMaintenance", "requireRecoveryContact", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireRecentPin"] },
    "POST /:groupId/early-access/mark-paid": { guards: ["blockIfPaidEarlyAccessDisabled", "earlyAccessLimiter", "sensitiveActionGuards"] }, "POST /:groupId/activate": { guards: ["sensitiveActionGuards"] }, "POST /:groupId/leave": { guards: ["sensitiveActionGuards"] },
    "POST /:groupId/dissolve": { guards: ["sensitiveActionGuards"] }, "PATCH /:groupId": { guards: ["sensitiveActionGuards"] }, "POST /:groupId/invite-link/regenerate": { guards: ["sensitiveActionGuards"] }, "POST /:groupId/renew": { guards: ["sensitiveActionGuards"] },
    "POST /:groupId/invitation-links": { guards: ["blockIfInvitationsDisabled", "sensitiveActionGuards"] }, "POST /invites/:memberId/accept": { guards: ["blockIfInvitationsDisabled", "sensitiveActionGuards"] },
    "POST /join-request": { guards: ["blockIfPublicJoiningDisabled", "requireRecoveryContact", "sensitiveActionGuards"] }, "POST /join-requests/:memberId/approve": { guards: ["blockIfPublicJoiningDisabled", "sensitiveActionGuards"] },
    "POST /:groupId/transfer-leadership": { guards: ["sensitiveActionGuards"] },
    "POST /:groupId/emergency-fund/repay": { guards: ["auditMoneyMovement", "blockDuringMaintenance", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature"] },
    // Deliberately WITHOUT the sensitive-action guards (each reason is recorded in the register or in the route's own comment):
    "POST /payout": { guards: [] },                                           // answers 400: payouts are system-driven; no state change
    "POST /:groupId/request-early-payout": { guards: [] },                    // informational: reports eligibility, changes nothing
    "POST /:groupId/invitation-links/revoke": { guards: ["blockIfInvitationsDisabled"] },   // revoke: explicitly excluded (register)
    "POST /invites/:memberId/decline": { guards: ["blockIfInvitationsDisabled"] },          // decline: explicitly excluded (register)
    "POST /join-requests/:memberId/reject": { guards: [] },                   // reject: explicitly excluded (register)
    "POST /:groupId/invitations/:memberId/cancel": { guards: ["blockIfInvitationsDisabled"] },   // OPEN founder confirmation: recommended to stay unguarded
    "POST /invite-links/redeem": { guards: ["blockIfInvitationsDisabled"] },               // OPEN founder confirmation: recommended to stay unguarded
    "POST /migration-confirmation/:checkpointId/confirm": { guards: ["sensitiveActionGuards"] },     // W33 (founder-approved): activates membership and commits the member to obligations
    "POST /migration-confirmation/:checkpointId/dispute": { guards: [] },     // OPEN founder confirmation
  },
  "wallet.ts": {
    "POST /deposit": { guards: ["mockFundingOnly", "auditMoneyMovement", "blockDuringMaintenance", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature"] },
    "POST /transfer": { guards: ["transferLimiter", "auditMoneyMovement", "blockDuringMaintenance", "requireRecoveryContact", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireTransactionAuthorisation"] },
    "POST /withdraw": { guards: ["auditMoneyMovement", "blockDuringMaintenance", "requireRecoveryContact", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireTransactionAuthorisation"] },
    "POST /statement/download-request": { guards: ["requireBoundDevice", "statementLimiter"] },   // produces a statement file: bound phone only
    "POST /verify-account": { guards: ["requireBoundDevice"] },                                   // read-like name enquiry: bound phone only
  },
  "utilities.ts": {
    "POST /airtime": { guards: ["auditMoneyMovement", "blockDuringMaintenance", "requireRecoveryContact", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireTransactionAuthorisation"] },
    "POST /airtime/schedule": { guards: ["auditMoneyMovement", "blockDuringMaintenance", "requireRecoveryContact", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireTransactionAuthorisation"] },
    "POST /data": { guards: ["auditMoneyMovement", "blockDuringMaintenance", "requireRecoveryContact", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireTransactionAuthorisation"] },
    "POST /bill": { guards: ["auditMoneyMovement", "blockDuringMaintenance", "requireRecoveryContact", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireTransactionAuthorisation"] },
    "DELETE /airtime/schedule/:id": { guards: [] },                          // cancels a FUTURE spend (reduces exposure); ownership is checked in the handler
  },
};
const KNOWN = ["auditMoneyMovement", "blockDuringMaintenance", "requireRecoveryContact", "requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireRecentPin", "requireTransactionAuthorisation", "sensitiveActionGuards", "mockFundingOnly", "transferLimiter", "statementLimiter", "earlyAccessLimiter",
  "blockIfPublicJoiningDisabled", "blockIfPaidEarlyAccessDisabled", "blockIfInvitationsDisabled"];
function parse(file: string): { found: Record<string, Entry>; mutatingCount: number } {
  const text = fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n"); const found: Record<string, Entry> = {};
  for (const line of text.split("\n")) { const m = /^router\.(post|put|patch|delete)\("([^"]+)",\s*(.*?)async\s*\(/.exec(line); if (!m) continue; found[`${m[1].toUpperCase()} ${m[2]}`] = { guards: KNOWN.filter(k => new RegExp(`\\b${k}\\b`).test(m[3])) }; }
  return { found, mutatingCount: (text.match(/^router\.(post|put|patch|delete)\(/gm) ?? []).length };
}

describe("customer money and group-authority routes: guard inventory (source level)", () => {
  for (const file of Object.keys(BASELINE)) {
    it(`${file}: every mutating route is on one line, is in the baseline, and carries exactly its recorded guards; nothing was added or lost`, () => {
      const { found, mutatingCount } = parse(file);
      expect(Object.keys(found).length, "a route registration spans several lines and was not read").toBe(mutatingCount);
      expect(Object.keys(found).sort()).toEqual(Object.keys(BASELINE[file]).sort());
      for (const [route, entry] of Object.entries(BASELINE[file])) expect([...found[route].guards].sort(), route).toEqual([...entry.guards].sort());
    });
  }
  it("every money-moving route (auditMoneyMovement) carries the bound phone, the server PIN check and the device signature; the five outward payment routes and the scheduled airtime also carry per-payment authorisation", () => {
    for (const file of Object.keys(BASELINE)) for (const [route, e] of Object.entries(parse(file).found)) {
      if (!e.guards.includes("auditMoneyMovement")) continue;
      for (const g of ["requireBoundDevice", "requirePinVerified", "requireDeviceSignature"]) expect(e.guards, `${file} ${route}`).toContain(g);
    }
    const authorised = Object.entries({ ...parse("wallet.ts").found, ...parse("utilities.ts").found }).filter(([, e]) => e.guards.includes("requireTransactionAuthorisation")).map(([r]) => r).sort();
    expect(authorised).toEqual(["POST /airtime", "POST /airtime/schedule", "POST /bill", "POST /data", "POST /transfer", "POST /withdraw"]);
  });
  it("group authority actions all carry the shared sensitive-action guards (server PIN, bound phone, signature, 15-minute check): the 14 actions of FG-35, and the contribution route carries them individually", () => {
    const g = parse("groups.ts").found; const guarded = Object.entries(g).filter(([, e]) => e.guards.includes("sensitiveActionGuards")).map(([r]) => r).sort();
    expect(guarded).toHaveLength(15); expect(guarded).toContain("POST /migration-confirmation/:checkpointId/confirm"); expect(guarded).toContain("POST /:groupId/transfer-leadership"); expect(guarded).toContain("POST /:groupId/dissolve"); expect(guarded).toContain("POST /:groupId/leave");      // the 14 group actions of FG-35; /contribute carries the same checks individually
    expect(g["POST /contribute"].guards).toEqual(expect.arrayContaining(["requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireRecentPin"]));
  });
  it("the unguarded set is exactly the recorded exclusions and open confirmations (a new unguarded customer route fails here until it is classified)", () => {
    const unguarded = Object.entries(parse("groups.ts").found).filter(([, e]) => !e.guards.some(x => ["sensitiveActionGuards", "requirePinVerified"].includes(x))).map(([r]) => r).sort();
    expect(unguarded).toEqual(["POST /:groupId/invitation-links/revoke", "POST /:groupId/invitations/:memberId/cancel", "POST /:groupId/request-early-payout", "POST /invite-links/redeem", "POST /invites/:memberId/decline", "POST /join-requests/:memberId/reject", "POST /migration-confirmation/:checkpointId/dispute", "POST /payout"]);
  });
});
