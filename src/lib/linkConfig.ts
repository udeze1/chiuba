// The production domain. Every referral and invite link in the app is built from it; EXPO_PUBLIC_APP_BASE_URL can override it
// for a build that must use another address (for example a staging domain). Universal Links / App Links for this domain are
// declared in app.json and need the association files served from it (see docs/INVITATION_LINK_PLATFORM_SETUP.md).
export const APP_BASE_URL = process.env.EXPO_PUBLIC_APP_BASE_URL ?? "https://chiuba.com";

export function buildReferralLink(code: string): string {
  return `${APP_BASE_URL}/r/${code}`;
}

export function buildGroupInviteLink(code: string): string {
  return `${APP_BASE_URL}/invite/${code}`;
}
