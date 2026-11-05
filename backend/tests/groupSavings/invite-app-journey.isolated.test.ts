import { describe, it, expect, vi, beforeEach } from "vitest";

// The recipient's side of an invitation link, inside the app. ISOLATED: the app's own link handling (src/navigation/linking.ts), pending-
// invitation memory (src/lib/pendingInvite.ts), Android install recovery (src/lib/installReferrer.ts) and the invitation data module
// (src/lib/groupInvites.ts) run as written; only the libraries that need a phone are replaced (secure storage, the navigation library,
// alerts, the Play install-referrer service, the network client).
//
// What this proves: with Chiuba ALREADY installed, a tapped invitation link is picked up by the app, remembered securely, and, once the person
// is signed in and unlocked, redeemed so the invitation appears on the home screen's card, including after the app is closed or while the person
// signs up. And on Android, the invitation token that the store redirect put in the Play install referrer is recovered after installation and
// follows the same path.
//
// What it CANNOT prove, and does not claim: that the operating system hands the link to the app (needs the signed build, the hosted association
// files and a real device), that Google Play returns the referrer on a real install, that the home screen renders the card, or anything for
// iOS after an install (there is no iOS recovery implemented). See docs/INVITATION_LINK_PLATFORM_SETUP.md and docs/CHiUBA_REAL_DEVICE_TESTING.md.

const store = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  setItemAsync: async (k: string, v: string) => { store.set(k, v); },
  getItemAsync: async (k: string) => store.get(k) ?? null,
  deleteItemAsync: async (k: string) => { store.delete(k); },
}));
const alertSpy = vi.fn();
const platform = { OS: "android" as "android" | "ios" };
vi.mock("react-native", () => ({ Alert: { alert: (...a: unknown[]) => alertSpy(...a) }, Platform: platform }));
const getInstallReferrerAsync = vi.fn();
vi.mock("expo-application", () => ({ getInstallReferrerAsync: () => getInstallReferrerAsync() }));

class FakeApiError extends Error {
  status: number; code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}
const apiRequest = vi.fn();
vi.mock("../../../src/lib/apiClient", () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a), ApiError: FakeApiError }));
let unlocked = true;
vi.mock("../../../src/lib/pushNavigation", () => ({ isUnlocked: () => unlocked }));

const defaultState = vi.fn(() => ({ routes: [{ name: "SomeScreen" }] }));
vi.mock("@react-navigation/native", () => ({ getStateFromPath: (...a: unknown[]) => (defaultState as any)(...a) }));

import { INSTALL_REFERRER_PARAM as SERVER_PARAM } from "../../src/lib/inviteRouting";

const KEY = "chiuba.pendingInviteToken";
const CHECKED = "chiuba.installReferrerChecked";
const TOKEN = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM";   // looks like a real 43-character link token
const navRef = () => ({ navigate: vi.fn() }) as any;

beforeEach(() => {
  store.clear(); alertSpy.mockReset(); apiRequest.mockReset(); defaultState.mockClear(); getInstallReferrerAsync.mockReset();
  unlocked = true; platform.OS = "android";
  vi.resetModules();
});

async function app() {
  const pending = await import("../../../src/lib/pendingInvite");
  const { linking } = await import("../../../src/navigation/linking");
  const referrer = await import("../../../src/lib/installReferrer");
  const invites = await import("../../../src/lib/groupInvites");
  return { pending, linking, referrer, invites };
}

describe("installed-app deep link: a tapped invitation link is picked up, not navigated", () => {
  it("the app's scheme and the production domain https://chiuba.com are both registered as link prefixes", async () => {
    const { linking } = await app();
    expect(linking.prefixes).toContain("chiuba://");
    expect(linking.prefixes).toContain("https://chiuba.com");                 // exactly this spelling; not chiuba.app, not chuba.com
  });

  it("opening /invite/<token> remembers the token (securely) and opens NO screen on its own", async () => {
    const { linking } = await app();
    const state = linking.getStateFromPath!(`/invite/${TOKEN}`, {} as any);
    expect(state).toBeUndefined();                                            // a locked app stays locked; a signed-out visitor sees no half screen
    await Promise.resolve();
    expect(store.get(KEY)).toBe(TOKEN);
    expect(defaultState).not.toHaveBeenCalled();
  });

  it("the token is read from the path exactly: query strings are ignored and escapes are decoded", async () => {
    const { linking } = await app();
    linking.getStateFromPath!(`invite/${TOKEN}?utm=share`, {} as any);
    await Promise.resolve();
    expect(store.get(KEY)).toBe(TOKEN);
    store.clear();
    linking.getStateFromPath!(`/invite/${encodeURIComponent("a/b+c==")}`, {} as any);
    await Promise.resolve();
    expect(store.get(KEY)).toBe("a/b+c==");
  });

  it("any other path is handled by the normal router, and /invite with nothing after it remembers nothing", async () => {
    const { linking } = await app();
    expect(linking.getStateFromPath!("/groups/abc", {} as any)).toEqual({ routes: [{ name: "SomeScreen" }] });
    expect(defaultState).toHaveBeenCalledTimes(1);
    linking.getStateFromPath!("/invite", {} as any);
    await Promise.resolve();
    expect(store.has(KEY)).toBe(false);
  });
});

describe("pending invitation: it waits through sign-up and sign-in, then appears on the home screen", () => {
  it("once signed in and unlocked the remembered link is redeemed for this account, the home screen is told to refresh, and NO screen is opened", async () => {
    const { pending } = await app();
    apiRequest.mockResolvedValue({ success: true, groupId: "g1", groupName: "Ajo" });
    const refreshed = vi.fn(); pending.subscribeInvitesChanged(refreshed);
    await pending.setPendingInviteToken(TOKEN);
    const ref = navRef();
    await pending.flushPendingInvite(ref);
    expect(apiRequest).toHaveBeenCalledWith("/groups/invite-links/redeem", { method: "POST", body: { token: TOKEN } });
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(ref.navigate).not.toHaveBeenCalled();                              // the person is not sent to a separate invitations screen
    expect(store.has(KEY)).toBe(false);                                       // used once, then forgotten
  });

  it("while the person is still signing up (app locked or signed out) nothing is redeemed and nothing is lost; it is redeemed as soon as they reach the app", async () => {
    const { pending } = await app();
    apiRequest.mockResolvedValue({ success: true });
    const refreshed = vi.fn(); pending.subscribeInvitesChanged(refreshed);
    unlocked = false;
    await pending.setPendingInviteToken(TOKEN);
    await pending.flushPendingInvite(navRef());
    expect(apiRequest).not.toHaveBeenCalled();
    expect(refreshed).not.toHaveBeenCalled();
    expect(store.get(KEY)).toBe(TOKEN);
    unlocked = true;
    await pending.flushPendingInvite(navRef());
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(refreshed).toHaveBeenCalledTimes(1);
  });

  it("it survives the app being closed and reopened (the token is in secure storage, not just in memory)", async () => {
    let { pending } = await app();
    await pending.setPendingInviteToken(TOKEN);
    vi.resetModules();                                                        // the app process ends; secure storage remains
    ({ pending } = await app());
    apiRequest.mockResolvedValue({ success: true });
    await pending.flushPendingInvite(navRef());
    expect(apiRequest).toHaveBeenCalledWith("/groups/invite-links/redeem", { method: "POST", body: { token: TOKEN } });
  });

  it("an expired, replaced, used-up or not-allowed link is explained once and then forgotten (no endless retries), and nothing is refreshed", async () => {
    const { pending } = await app();
    apiRequest.mockRejectedValue(new FakeApiError(410, "This invitation link has expired", "LINK_EXPIRED"));
    const refreshed = vi.fn(); pending.subscribeInvitesChanged(refreshed);
    await pending.setPendingInviteToken(TOKEN);
    await pending.flushPendingInvite(navRef());
    await pending.flushPendingInvite(navRef());
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][1]).toBe("This invitation link has expired");
    expect(store.has(KEY)).toBe(false);
    expect(refreshed).not.toHaveBeenCalled();
  });

  it("a network failure is retried a few times, then dropped quietly", async () => {
    const { pending } = await app();
    apiRequest.mockRejectedValue(new Error("Network request failed"));
    await pending.setPendingInviteToken(TOKEN);
    for (let i = 0; i < 5; i++) await pending.flushPendingInvite(navRef());
    expect(apiRequest.mock.calls.length).toBeGreaterThan(1);
    expect(apiRequest.mock.calls.length).toBeLessThanOrEqual(4);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(store.has(KEY)).toBe(false);
  });

  it("opening a link does not admit anyone: the only call the app makes with it is the redeem that creates a PENDING invitation", async () => {
    const { pending } = await app();
    apiRequest.mockResolvedValue({ success: true });
    await pending.setPendingInviteToken(TOKEN);
    await pending.flushPendingInvite(navRef());
    expect(apiRequest.mock.calls.map(c => c[0])).toEqual(["/groups/invite-links/redeem"]);   // never /accept: the person must accept on the card
  });

  it("subscribers can leave, and one failing subscriber does not stop the others", async () => {
    const { pending } = await app();
    apiRequest.mockResolvedValue({ success: true });
    const a = vi.fn(), c = vi.fn();
    const bad = vi.fn(() => { throw new Error("screen crashed"); });
    const offA = pending.subscribeInvitesChanged(a); pending.subscribeInvitesChanged(bad); pending.subscribeInvitesChanged(c);
    offA();
    await pending.setPendingInviteToken(TOKEN);
    await pending.flushPendingInvite(navRef());
    expect(a).not.toHaveBeenCalled(); expect(bad).toHaveBeenCalled(); expect(c).toHaveBeenCalledTimes(1);
  });
});

describe("Android: an invitation opened BEFORE Chiuba was installed is recovered from the Google Play install referrer", () => {
  it("the parameter name the store redirect writes is the one the app reads", async () => {
    const { referrer } = await app();
    expect(referrer.INSTALL_REFERRER_PARAM).toBe(SERVER_PARAM);
  });

  it("only a referrer carrying a link-shaped token yields a token; anything else is ignored", async () => {
    const { referrer } = await app();
    expect(referrer.inviteTokenFromReferrer(`${SERVER_PARAM}=${TOKEN}`)).toBe(TOKEN);
    expect(referrer.inviteTokenFromReferrer(`utm_source=google-play&${SERVER_PARAM}=${TOKEN}&utm_medium=organic`)).toBe(TOKEN);
    expect(referrer.inviteTokenFromReferrer(`?${SERVER_PARAM}=${TOKEN}`)).toBe(TOKEN);
    for (const bad of [null, undefined, "", "utm_source=google-play&utm_medium=organic", `${SERVER_PARAM}=short`, `${SERVER_PARAM}=${"a".repeat(201)}`, `${SERVER_PARAM}=has space and more padding`, `other=${TOKEN}`]) {
      expect(referrer.inviteTokenFromReferrer(bad as string | null | undefined)).toBeNull();
    }
  });

  it("on the first launch the token is remembered exactly like a tapped link, then redeemed after sign-in for the signed-in account", async () => {
    const { referrer, pending } = await app();
    getInstallReferrerAsync.mockResolvedValue(`${SERVER_PARAM}=${TOKEN}`);
    unlocked = false;                                                         // brand new install: not signed in yet
    expect(await referrer.recoverInstallReferrer()).toBe("recovered");
    expect(store.get(KEY)).toBe(TOKEN);
    expect(store.get(CHECKED)).toBe("1");
    apiRequest.mockResolvedValue({ success: true });
    await pending.flushPendingInvite(navRef());
    expect(apiRequest).not.toHaveBeenCalled();                                // nothing is redeemed until there IS a signed-in account
    unlocked = true;                                                          // sign-up and sign-in complete
    await pending.flushPendingInvite(navRef());
    expect(apiRequest).toHaveBeenCalledWith("/groups/invite-links/redeem", { method: "POST", body: { token: TOKEN } });
  });

  it("the referrer is read once per install: a later launch never re-applies an old invitation", async () => {
    const { referrer } = await app();
    getInstallReferrerAsync.mockResolvedValue(`${SERVER_PARAM}=${TOKEN}`);
    expect(await referrer.recoverInstallReferrer()).toBe("recovered");
    store.delete(KEY);                                                        // the invitation was used or dropped
    expect(await referrer.recoverInstallReferrer()).toBe("skipped");
    expect(getInstallReferrerAsync).toHaveBeenCalledTimes(1);
    expect(store.has(KEY)).toBe(false);
  });

  it("an install with no invitation (an ordinary store install) recovers nothing and is not asked again", async () => {
    const { referrer } = await app();
    getInstallReferrerAsync.mockResolvedValue("utm_source=google-play&utm_medium=organic");
    expect(await referrer.recoverInstallReferrer()).toBe("none");
    expect(store.has(KEY)).toBe(false); expect(store.get(CHECKED)).toBe("1");
    expect(await referrer.recoverInstallReferrer()).toBe("skipped");
  });

  it("if the Play service does not answer, nothing is lost: it tries again on the next launch", async () => {
    const { referrer } = await app();
    getInstallReferrerAsync.mockRejectedValueOnce(new Error("Play service unavailable"));
    expect(await referrer.recoverInstallReferrer()).toBe("none");
    expect(store.has(CHECKED)).toBe(false);
    getInstallReferrerAsync.mockResolvedValueOnce(`${SERVER_PARAM}=${TOKEN}`);
    expect(await referrer.recoverInstallReferrer()).toBe("recovered");
  });

  it("iOS never reads an install referrer (there is none): it does nothing, and says so", async () => {
    platform.OS = "ios";
    const { referrer } = await app();
    expect(await referrer.recoverInstallReferrer()).toBe("skipped");
    expect(getInstallReferrerAsync).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  });

  it("a recovered but expired or used-up invitation is refused by the server and is not accepted", async () => {
    const { referrer, pending } = await app();
    getInstallReferrerAsync.mockResolvedValue(`${SERVER_PARAM}=${TOKEN}`);
    await referrer.recoverInstallReferrer();
    apiRequest.mockRejectedValue(new FakeApiError(410, "This invitation link has expired", "LINK_EXPIRED"));
    await pending.flushPendingInvite(navRef());
    expect(alertSpy.mock.calls[0][1]).toBe("This invitation link has expired");
    expect(apiRequest.mock.calls.map(c => c[0])).toEqual(["/groups/invite-links/redeem"]);   // validated on the server; never accepted from the app side
  });
});

describe("the invitation card's data", () => {
  const base = {
    id: "m1", groupId: "g1", groupName: "Ajo Alpha", location: "Enugu", contributionAmount: 5000, frequency: "weekly", invitedByName: "Ada", invitedByAvatarUrl: null,
    totalCycles: 8, startDate: "2026-12-01", payoutOrder: "rotation", maxMembers: 8, spotsLeft: 3, canAccept: true,
  };

  it("shows only terms the server returned, and nothing is invented for a term that is missing", async () => {
    const { invites } = await app();
    const lines = invites.inviteTermLines(base);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^8 weekly cycles, starting .*2026/);
    expect(lines[1]).toBe("Payout order: rotation");
    expect(lines[2]).toBe("3 of 8 places left");
    expect(invites.inviteTermLines({ ...base, totalCycles: null, startDate: null, payoutOrder: null, maxMembers: null, spotsLeft: null })).toEqual([]);
    expect(invites.inviteTermLines({ ...base, payoutOrder: "paid_early_access" })[1]).toBe("Payout order: paid early access");
  });

  it("loads the real pending invitations, and accepting or declining are plain requests the server may refuse", async () => {
    const { invites } = await app();
    apiRequest.mockResolvedValueOnce({ invites: [base, { ...base, id: "m2", groupName: "Beta" }] });
    expect((await invites.fetchGroupInvites()).map(i => i.groupName)).toEqual(["Ajo Alpha", "Beta"]);   // several at once are supported
    expect(apiRequest).toHaveBeenLastCalledWith("/groups/invites/mine");
    apiRequest.mockResolvedValue({});
    await invites.acceptGroupInvite("m1");
    expect(apiRequest).toHaveBeenLastCalledWith("/groups/invites/m1/accept", { method: "POST" });
    await invites.declineGroupInvite("m2");
    expect(apiRequest).toHaveBeenLastCalledWith("/groups/invites/m2/decline", { method: "POST" });
    apiRequest.mockRejectedValue(new FakeApiError(410, "This invitation link has reached its limit", "LINK_USED"));
    await expect(invites.acceptGroupInvite("m1")).rejects.toMatchObject({ status: 410 });   // refused: the screen shows the reason and nothing changed
  });
});

describe("iPhone: there is no automatic recovery after install; the supported journey is to tap the original link again", () => {
  const SERVER_INVITE = { id: "m1", groupId: "g1", groupName: "Ajo Alpha", location: "", contributionAmount: 5000, frequency: "weekly", invitedByName: "Ada", invitedByAvatarUrl: null, totalCycles: 8, startDate: "2026-12-01", payoutOrder: "rotation", maxMembers: 8, spotsLeft: 3, canAccept: true };

  it("after installing from the App Store the app finds no invitation by itself: nothing is remembered and nothing is redeemed", async () => {
    platform.OS = "ios";
    const { referrer, pending } = await app();
    expect(await referrer.recoverInstallReferrer()).toBe("skipped");           // iOS has no install referrer
    await pending.flushPendingInvite(navRef());
    expect(apiRequest).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  });

  it("after the account exists, tapping the ORIGINAL link opens the app, which waits for sign-in, then redeems it and the card re-reads the server", async () => {
    platform.OS = "ios";
    const { pending, linking, invites } = await app();
    unlocked = false;                                                         // account creation / sign-in still in progress
    linking.getStateFromPath!(`/invite/${TOKEN}`, {} as any);                 // the original link, tapped again (Universal Link into the app)
    await Promise.resolve();
    expect(store.get(KEY)).toBe(TOKEN);
    await pending.flushPendingInvite(navRef());
    expect(apiRequest).not.toHaveBeenCalled();                                // no signed-in account yet: nothing is sent, nothing is shown
    apiRequest.mockImplementation(async (path: string) => path === "/groups/invites/mine" ? { invites: [SERVER_INVITE] } : { success: true });
    const shown: string[][] = [];
    const controller = invites.createInvitesController({ fetch: invites.fetchGroupInvites, accept: invites.acceptGroupInvite, decline: invites.declineGroupInvite, notify: () => undefined, errorMessage: invites.invitesErrorMessage, onChange: s => shown.push(s.invites.map(i => i.id)) });
    pending.subscribeInvitesChanged(() => { void controller.load(); });
    unlocked = true;                                                          // signed in
    await pending.flushPendingInvite(navRef());
    await vi.waitFor(() => expect(controller.getState().invites.map(i => i.id)).toEqual(["m1"]));
    expect(apiRequest.mock.calls.map(c => c[0])).toEqual(["/groups/invite-links/redeem", "/groups/invites/mine"]);   // redeemed, then the card's data is read from the server
    expect(controller.getState().invites[0].canAccept).toBe(true);
  });

  it("the card shows what the server says NOW: if the link was revoked or replaced after it was redeemed, the invitation is shown as closed, not acceptable", async () => {
    platform.OS = "ios";
    const { invites } = await app();
    apiRequest.mockResolvedValue({ invites: [{ ...SERVER_INVITE, canAccept: false, closedReason: "This invitation was replaced by a newer link. Ask the group's leader for the current link." }] });
    const [only] = await invites.fetchGroupInvites();
    const model = invites.inviteCardModel(only, { collapsible: true, open: false });
    expect(model).toMatchObject({ showAccept: false, declineLabel: "Dismiss" });
    expect(model.closedMessage).toMatch(/replaced by a newer link/);
  });

  it.each([
    [404, "Invalid invitation link", "INVALID_LINK"],
    [410, "This invitation link has expired", "LINK_EXPIRED"],
    [410, "This invitation link is no longer valid", "LINK_REVOKED"],
    [410, "This invitation link has reached its limit", "LINK_USED"],
    [403, "You're already in 2 group(s), the current limit.", "RULE_BLOCKED"],
  ])("tapping the original link when the server answers %s %s: the reason is shown once, the link is forgotten, no card appears, and the token is never shown", async (status, message, code) => {
    platform.OS = "ios";
    const { pending, linking } = await app();
    apiRequest.mockRejectedValue(new FakeApiError(status, message, code));
    const refreshed = vi.fn(); pending.subscribeInvitesChanged(refreshed);
    linking.getStateFromPath!(`/invite/${TOKEN}`, {} as any);
    await Promise.resolve();
    await pending.flushPendingInvite(navRef());
    await pending.flushPendingInvite(navRef());                               // nothing left to retry
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][1]).toBe(message);
    expect(JSON.stringify(alertSpy.mock.calls)).not.toContain(TOKEN);
    expect(store.has(KEY)).toBe(false);
    expect(refreshed).not.toHaveBeenCalled();
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it("tapping the link twice quickly redeems it once", async () => {
    platform.OS = "ios";
    const { pending, linking } = await app();
    apiRequest.mockResolvedValue({ success: true });
    linking.getStateFromPath!(`/invite/${TOKEN}`, {} as any); linking.getStateFromPath!(`/invite/${TOKEN}`, {} as any);
    await Promise.resolve();
    await Promise.all([pending.flushPendingInvite(navRef()), pending.flushPendingInvite(navRef())]);
    expect(apiRequest.mock.calls.filter(c => c[0] === "/groups/invite-links/redeem")).toHaveLength(1);
  });
});
