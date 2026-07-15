// Placeholder until the production domain is purchased — once it is, only
// EXPO_PUBLIC_APP_BASE_URL needs to change (env var, not a code edit) and every
// referral/invite link in the app updates automatically.
export const APP_BASE_URL = process.env.EXPO_PUBLIC_APP_BASE_URL ?? "https://chiuba.app";

export function buildReferralLink(code: string): string {
  return `${APP_BASE_URL}/r/${code}`;
}

export function buildGroupInviteLink(code: string): string {
  return `${APP_BASE_URL}/invite/${code}`;
}
