import { describe, it, expect, vi } from "vitest";

// The home screen's invitation card, as far as it can be tested without a phone. ISOLATED: the real decision code from
// src/lib/groupInvites.ts (what the card shows, what Accept / Decline / refresh do) with only the network, the alert and the phone's
// app-state events replaced.
//
// What this proves: which lines and buttons the card has in each state, that details fold and unfold, that several invitations are
// shown without duplicates, that only one action runs at a time, that the list is always re-read from the server after an action (so a card
// leaves only when the server says so), that a slow old answer never overwrites a newer one, and that the card refreshes when the app returns
// to the foreground and when a link has been redeemed.
// What it CANNOT prove: that the card is drawn directly below the balance card, looks right, or responds to taps on a real device (those are
// in docs/CHiUBA_REAL_DEVICE_TESTING.md section 7C). The drawing itself is covered only by the typecheck.

const { FakeApiError } = vi.hoisted(() => ({
  FakeApiError: class extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } },
}));
vi.mock("../../../src/lib/apiClient", () => ({ apiRequest: vi.fn(), ApiError: FakeApiError }));

import { inviteCardModel, dedupeInvites, createInvitesController, wireInvitesRefresh, invitesErrorMessage, type GroupInvite } from "../../../src/lib/groupInvites";

const inv = (over: Partial<GroupInvite> = {}): GroupInvite => ({
  id: "m1", groupId: "g1", groupName: "Ajo Alpha", location: "Enugu", contributionAmount: 5000, frequency: "weekly", invitedByName: "Ada", invitedByAvatarUrl: null,
  totalCycles: 8, startDate: "2026-12-01", payoutOrder: "rotation", maxMembers: 8, spotsLeft: 3, canAccept: true, ...over,
});

describe("what the card shows", () => {
  it("on Home the details are folded away until asked for, and the toggle says so", () => {
    const closed = inviteCardModel(inv(), { collapsible: true, open: false });
    expect(closed).toMatchObject({ title: "Ajo Alpha", location: "Enugu", amountLine: "₦5,000 / weekly", invitedByLine: "Invited by Ada", termLines: [], hasTerms: true, showDetailsToggle: true, detailsToggleLabel: "View details", showAccept: true, declineLabel: "Decline", closedMessage: null });
    const open = inviteCardModel(inv(), { collapsible: true, open: true });
    expect(open.termLines).toHaveLength(3);
    expect(open.termLines[0]).toMatch(/^8 weekly cycles, starting .*2026/);
    expect(open.termLines.slice(1)).toEqual(["Payout order: rotation", "3 of 8 places left"]);
    expect(open.detailsToggleLabel).toBe("Hide details");
  });

  it("expanding and collapsing again returns to exactly the folded view", () => {
    const a = inviteCardModel(inv(), { collapsible: true, open: false });
    inviteCardModel(inv(), { collapsible: true, open: true });
    expect(inviteCardModel(inv(), { collapsible: true, open: false })).toEqual(a);
  });

  it("on the full invitations screen the details are always shown and there is no toggle", () => {
    const m = inviteCardModel(inv(), { collapsible: false, open: true });
    expect(m.termLines).toHaveLength(3);
    expect(m.showDetailsToggle).toBe(false);
  });

  it("a group with no terms set shows none and has nothing to fold; an empty location is not shown", () => {
    const m = inviteCardModel(inv({ totalCycles: null, startDate: null, payoutOrder: null, maxMembers: null, spotsLeft: null, location: "" }), { collapsible: true, open: false });
    expect(m).toMatchObject({ termLines: [], hasTerms: false, showDetailsToggle: false, location: null });
  });

  it("an invitation that can no longer be accepted has no Accept button, says why, and offers Dismiss", () => {
    const withReason = inviteCardModel(inv({ canAccept: false, closedReason: "This invitation link has expired" }), { collapsible: true, open: false });
    expect(withReason).toMatchObject({ showAccept: false, declineLabel: "Dismiss", closedMessage: "This invitation link has expired" });
    const noReason = inviteCardModel(inv({ canAccept: false }), { collapsible: true, open: false });
    expect(noReason.closedMessage).toMatch(/can no longer be accepted/);
    expect(noReason.showAccept).toBe(false);
  });

  it("the card is built only from the invitation it is given: nothing is invented", () => {
    const m = inviteCardModel(inv({ payoutOrder: null, startDate: null }), { collapsible: false, open: true });
    expect(m.termLines).toEqual(["8 weekly cycles", "3 of 8 places left"]);
    expect(JSON.stringify(m)).not.toMatch(/phone|balance|account/i);
  });

  it("several invitations are all kept, in order, and the same invitation is never drawn twice", () => {
    const list = [inv({ id: "a", groupName: "A" }), inv({ id: "b", groupName: "B" }), inv({ id: "a", groupName: "A again" }), inv({ id: "c", groupName: "C" })];
    expect(dedupeInvites(list).map(i => `${i.id}:${i.groupName}`)).toEqual(["a:A", "b:B", "c:C"]);
  });
});

/** A controller wired to fakes, with the server's list held in `server` and every state change recorded. */
function harness(server: { list: GroupInvite[] }, over: Partial<Parameters<typeof createInvitesController>[0]> = {}) {
  const states: { invites: string[]; busyId: string | null }[] = [];
  const notified: [string, string][] = [];
  const calls: string[] = [];
  const c = createInvitesController({
    fetch: async () => { calls.push("fetch"); return server.list.map(i => ({ ...i })); },
    accept: async (id) => { calls.push(`accept:${id}`); server.list = server.list.filter(i => i.id !== id); },
    decline: async (id) => { calls.push(`decline:${id}`); server.list = server.list.filter(i => i.id !== id); },
    notify: (t, m) => { notified.push([t, m]); },
    errorMessage: invitesErrorMessage,
    onChange: (s) => states.push({ invites: s.invites.map(i => i.id), busyId: s.busyId }),
    ...over,
  });
  return { c, states, notified, calls };
}

describe("loading, accepting and declining", () => {
  it("shows the server's pending invitations, several at once, without duplicates", async () => {
    const server = { list: [inv({ id: "a" }), inv({ id: "b" }), inv({ id: "a" })] };
    const { c } = harness(server);
    await c.load();
    expect(c.getState().invites.map(i => i.id)).toEqual(["a", "b"]);
  });

  it("when the list cannot be read the card is hidden, never stale", async () => {
    const server = { list: [inv({ id: "a" })] };
    const { c } = harness(server);
    await c.load();
    expect(c.getState().invites).toHaveLength(1);
    const bad = harness(server, { fetch: async () => { throw new FakeApiError(500, "boom"); } });
    await bad.c.load();
    expect(bad.c.getState().invites).toEqual([]);
  });

  it("accepting: the person is told, the list is re-read, and the card goes only because the server no longer lists it", async () => {
    const server = { list: [inv({ id: "a", groupName: "Alpha" }), inv({ id: "b", groupName: "Beta" })] };
    const { c, notified, calls } = harness(server);
    await c.load();
    await c.accept(c.getState().invites[0]);
    expect(notified).toEqual([["Joined!", "You're now a member of Alpha."]]);
    expect(calls).toEqual(["fetch", "accept:a", "fetch"]);
    expect(c.getState().invites.map(i => i.id)).toEqual(["b"]);
    expect(c.getState().busyId).toBeNull();
  });

  it("a refused acceptance (full group, limit, expired link) shows the server's reason, changes nothing, and keeps the card", async () => {
    const server = { list: [inv({ id: "a" })] };
    const { c, notified } = harness(server, { accept: async () => { throw new FakeApiError(410, "This invitation link has reached its limit"); } });
    await c.load();
    await c.accept(c.getState().invites[0]);
    expect(notified).toEqual([["Couldn't accept invitation", "This invitation link has reached its limit"]]);
    expect(c.getState().invites.map(i => i.id)).toEqual(["a"]);
    expect(c.getState().busyId).toBeNull();
  });

  it("a failure with no server reason falls back to plain words, never to technical text or a token", async () => {
    const server = { list: [inv({ id: "a" })] };
    const { c, notified } = harness(server, { accept: async () => { throw new Error("Network request failed for https://x/invite/SECRETTOKENSECRETTOKEN12345"); } });
    await c.load();
    await c.accept(c.getState().invites[0]);
    expect(notified[0]).toEqual(["Couldn't accept invitation", "Couldn't accept this invitation. Try again."]);
    expect(JSON.stringify(notified)).not.toContain("SECRETTOKEN");
  });

  it("declining removes the card quietly; a failed decline says so and keeps it", async () => {
    const server = { list: [inv({ id: "a" }), inv({ id: "b" })] };
    const ok = harness(server);
    await ok.c.load();
    await ok.c.decline(ok.c.getState().invites[1]);
    expect(ok.notified).toEqual([]);
    expect(ok.c.getState().invites.map(i => i.id)).toEqual(["a"]);
    const bad = harness({ list: [inv({ id: "a" })] }, { decline: async () => { throw new FakeApiError(400, "This invitation is no longer pending"); } });
    await bad.c.load();
    await bad.c.decline(bad.c.getState().invites[0]);
    expect(bad.notified).toEqual([["Couldn't decline invitation", "This invitation is no longer pending"]]);
  });

  it("only one action runs at a time, the busy card is marked while it runs, and it is cleared afterwards", async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const server = { list: [inv({ id: "a" }), inv({ id: "b" })] };
    const { c, states, calls } = harness(server, { accept: async (id) => { calls.push(`accept:${id}`); await gate; server.list = server.list.filter(i => i.id !== id); } });
    await c.load();
    const [a, b] = c.getState().invites;
    const first = c.accept(a);
    const second = c.accept(b);                                               // a second tap while the first is still running
    expect(c.getState().busyId).toBe("a");
    release();
    await Promise.all([first, second]);
    expect(calls.filter(x => x.startsWith("accept:"))).toEqual(["accept:a"]);   // the second was ignored
    expect(states.some(s => s.busyId === "a")).toBe(true);
    expect(c.getState().busyId).toBeNull();
    expect(c.getState().invites.map(i => i.id)).toEqual(["b"]);
  });

  it("a slow older answer never overwrites a newer one", async () => {
    const resolvers: ((list: GroupInvite[]) => void)[] = [];
    const { c } = harness({ list: [] }, { fetch: () => new Promise<GroupInvite[]>(r => { resolvers.push(r); }) });
    const older = c.load();                                                   // asked first
    const newer = c.load();                                                   // asked second (the app came back to the foreground)
    resolvers[1]([inv({ id: "new" })]);                                       // the newer answer arrives first
    await newer;
    resolvers[0]([inv({ id: "old" })]);                                       // the older, slower answer arrives last
    await older;
    expect(c.getState().invites.map(i => i.id)).toEqual(["new"]);
  });
});

describe("when the card refreshes", () => {
  function wires() {
    const load = vi.fn();
    let appStateListener: ((s: string) => void) | null = null; let removed = 0;
    let changedListener: (() => void) | null = null; let unsubscribed = 0;
    const cleanup = wireInvitesRefresh({
      onAppState: (l) => { appStateListener = l; return { remove: () => { removed++; appStateListener = null; } }; },
      subscribeChanged: (l) => { changedListener = l; return () => { unsubscribed++; changedListener = null; }; },
      load,
    });
    return { load, cleanup, fireAppState: (s: string) => appStateListener?.(s), fireChanged: () => changedListener?.(), counts: () => ({ removed, unsubscribed }) };
  }

  it("when the app returns to the foreground, and not for any other app state", () => {
    const w = wires();
    w.fireAppState("background"); w.fireAppState("inactive");
    expect(w.load).not.toHaveBeenCalled();
    w.fireAppState("active");
    expect(w.load).toHaveBeenCalledTimes(1);
  });

  it("the moment an invitation link has been redeemed", () => {
    const w = wires();
    w.fireChanged();
    expect(w.load).toHaveBeenCalledTimes(1);
  });

  it("leaving the screen removes both listeners, so nothing refreshes a screen that is gone", () => {
    const w = wires();
    w.cleanup();
    expect(w.counts()).toEqual({ removed: 1, unsubscribed: 1 });
    w.fireAppState("active"); w.fireChanged();
    expect(w.load).not.toHaveBeenCalled();
  });

  it("a refresh through the controller reads the server again and shows what is there now", async () => {
    const server = { list: [inv({ id: "a" })] };
    const { c } = harness(server);
    const w = { handlers: [] as (() => void)[] };
    wireInvitesRefresh({ onAppState: (l) => { w.handlers.push(() => l("active")); return { remove: () => undefined }; }, subscribeChanged: () => () => undefined, load: () => { void c.load(); } });
    await c.load();
    server.list = [inv({ id: "a" }), inv({ id: "z", groupName: "Redeemed while away" })];
    w.handlers[0]();                                                          // the app returns to the foreground
    await vi.waitFor(() => expect(c.getState().invites.map(i => i.id)).toEqual(["a", "z"]));
  });
});
