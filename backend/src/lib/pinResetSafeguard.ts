// ── TEMPORARY PRE-LAUNCH SAFEGUARD (founder decisions of 7 December 2026; FG-37) ──────────────────────────────────────────────────────────────
// Every FORGOTTEN-PIN reset (Login or Transaction PIN) goes to review, whatever phone it comes from: a phone and its number are not proof of the owner. This is NOT the recovery answer: no case can
// currently be approved, so a forgotten PIN has no way back. While it is on, PRODUCTION REFUSES TO START (lib/productionReadinessGate.ts), and the trusted-phone rule (FG-36) is dormant, not removed.
// Turning it off requires a recovery route that works and has been tested, and the founder's decision.
// Deliberately imports nothing, so the start-up gate can read it. An object only so tests can exercise the retained self-service logic; nothing in the product changes it.
export const pinResetSafeguard = { reviewOnly: true };

/** Separate contact channels the founder has accepted for confirming that the customer started a recovery (3 December 2026). Empty = no case can be approved, and production refuses to start. */
// 8 December 2026: a previously verified email is accepted as a POTENTIAL channel. Counsel has NOT confirmed it, so production never accepts it; elsewhere it must be switched on deliberately, for synthetic
// testing only. Changing counselConfirmedEmailChannel is a founder decision made on counsel's written answer.
export const counselConfirmedEmailChannel = false;
const emailChannelOn = counselConfirmedEmailChannel || (process.env.NODE_ENV !== "production" && process.env.RECOVERY_EMAIL_CHANNEL_TEST === "true");
export const APPROVED_CONTACT_CHANNELS: string[] = emailChannelOn ? ["verified_email"] : [];
