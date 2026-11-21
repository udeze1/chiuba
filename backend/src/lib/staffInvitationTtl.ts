// Day 45: validated lifetime of a staff invitation. A malformed STAFF_INVITATION_TTL_HOURS must never silently become NaN (an invitation that "expires" at an invalid date) or an unreasonably long window.
//   * variable NOT set at all  -> the documented default, 72 hours
//   * set                      -> must be a plain positive whole number of hours, 1..168 (one week); anything else (empty, "72h", "1e3", "-5", "0", "0x10", " ", "NaN", 169, 1.5) is REFUSED
// The database enforces the same window (staff_invitations_expiry_window: expires_at > created_at AND <= created_at + 168 h), so even a bypassed backend cannot store a longer invitation.
export const DEFAULT_INVITATION_TTL_HOURS = 72;
export const MAX_INVITATION_TTL_HOURS = 168;

export type InvitationTtl = { ok: true; hours: number } | { ok: false; reason: "malformed" | "out_of_range" };

export function resolveInvitationTtlHours(raw: string | undefined): InvitationTtl {
  if (raw === undefined) return { ok: true, hours: DEFAULT_INVITATION_TTL_HOURS };
  if (!/^[0-9]{1,4}$/.test(raw)) return { ok: false, reason: "malformed" };
  const hours = Number(raw);
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > MAX_INVITATION_TTL_HOURS) return { ok: false, reason: "out_of_range" };
  return { ok: true, hours };
}
