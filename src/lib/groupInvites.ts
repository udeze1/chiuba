import { apiRequest, ApiError } from "./apiClient";

// The recipient's side of a group invitation: what is shown and the three calls behind it. One module, used by the home screen's
// invitation card and the full invitations screen, so both always show and do the same thing.

export type GroupInvite = {
  id: string;
  groupId: string;
  groupName: string;
  location: string;
  contributionAmount: number;
  frequency: string;
  invitedByName: string;
  invitedByAvatarUrl: string | null;
  // The group's real terms, as the server holds them (null where the group has not set one).
  totalCycles: number | null;
  startDate: string | null;
  payoutOrder: string | null;
  maxMembers: number | null;
  spotsLeft: number | null;
  // false once the group's link was replaced, stopped or has expired: the invitation can no longer be accepted.
  canAccept: boolean;
  closedReason?: string;
};

const startOf = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });

// The detail lines of an invitation, built only from fields the server actually returned. A term that is absent is simply not shown;
// nothing is filled in.
export function inviteTermLines(invite: GroupInvite): string[] {
  const lines: string[] = [];
  if (invite.totalCycles) lines.push(`${invite.totalCycles} ${invite.frequency} cycles${invite.startDate ? `, starting ${startOf(invite.startDate)}` : ""}`);
  if (invite.payoutOrder) lines.push(`Payout order: ${invite.payoutOrder.replace(/_/g, " ")}`);
  if (invite.maxMembers != null && invite.spotsLeft != null) lines.push(`${invite.spotsLeft} of ${invite.maxMembers} places left`);
  return lines;
}

// The words the person sees when a request fails: the server's own reason when it gave one, otherwise a plain fallback. Never a token.
export const invitesErrorMessage = (err: unknown, fallback: string): string => (err instanceof ApiError ? err.message : fallback);

export async function fetchGroupInvites(): Promise<GroupInvite[]> {
  const res = await apiRequest<{ invites: GroupInvite[] }>("/groups/invites/mine");
  return res.invites;
}

// Accepting is a request, not a certainty: the server checks the link, the group's capacity and the person's membership limit again
// and may refuse, in which case this throws and nothing has changed.
export async function acceptGroupInvite(id: string): Promise<void> {
  await apiRequest(`/groups/invites/${id}/accept`, { method: "POST" });
}

export async function declineGroupInvite(id: string): Promise<void> {
  await apiRequest(`/groups/invites/${id}/decline`, { method: "POST" });
}

// ── What the invitation card shows (pure, so it can be tested without a phone) ───────────────────────────────────
// The component only draws this. Everything it decides lives here: which lines appear, whether the details are folded away, whether
// Accept exists at all, and what the second button says.
export type InviteCardModel = {
  title: string;
  location: string | null;
  amountLine: string;
  termLines: string[];            // already limited to what should be visible now
  hasTerms: boolean;
  showDetailsToggle: boolean;
  detailsToggleLabel: string;
  invitedByLine: string;
  showAccept: boolean;
  declineLabel: string;
  closedMessage: string | null;   // the reason the invitation can no longer be accepted
};

export function inviteCardModel(invite: GroupInvite, view: { collapsible: boolean; open: boolean }): InviteCardModel {
  const all = inviteTermLines(invite);
  const visible = !view.collapsible || view.open;
  return {
    title: invite.groupName,
    location: invite.location || null,
    amountLine: `₦${invite.contributionAmount.toLocaleString()} / ${invite.frequency}`,
    termLines: visible ? all : [],
    hasTerms: all.length > 0,
    showDetailsToggle: view.collapsible && all.length > 0,
    detailsToggleLabel: view.open ? "Hide details" : "View details",
    invitedByLine: `Invited by ${invite.invitedByName}`,
    showAccept: invite.canAccept,
    declineLabel: invite.canAccept ? "Decline" : "Dismiss",
    closedMessage: invite.canAccept ? null : (invite.closedReason ?? "This invitation can no longer be accepted. Ask the group's leader for a new link."),
  };
}

// One card per invitation: the server should never send the same invitation twice, but a card must never be drawn twice if it does.
export function dedupeInvites(list: GroupInvite[]): GroupInvite[] {
  const seen = new Set<string>();
  return list.filter(i => (seen.has(i.id) ? false : (seen.add(i.id), true)));
}

// ── The home screen's invitation behaviour (pure; the screen supplies the phone-specific parts) ──────────────────
export type InvitesState = { invites: GroupInvite[]; busyId: string | null };
export type InvitesDeps = {
  fetch: () => Promise<GroupInvite[]>;
  accept: (id: string) => Promise<void>;
  decline: (id: string) => Promise<void>;
  notify: (title: string, message: string) => void;
  errorMessage: (err: unknown, fallback: string) => string;
  onChange: (state: InvitesState) => void;
};

export function createInvitesController(d: InvitesDeps) {
  let state: InvitesState = { invites: [], busyId: null };
  let latest = 0;
  const set = (patch: Partial<InvitesState>) => { state = { ...state, ...patch }; d.onChange(state); };

  // Always reads the server. A slow, older answer can never overwrite a newer one. A failure shows no cards rather than stale ones.
  async function load(): Promise<void> {
    const mine = ++latest;
    try {
      const list = dedupeInvites(await d.fetch());
      if (mine === latest) set({ invites: list });
    } catch {
      if (mine === latest) set({ invites: [] });
    }
  }

  // One action at a time. Whatever the server answers, the list is then re-read, so the card disappears only if the server says so.
  async function act(invite: GroupInvite, run: () => Promise<void>, onOk: () => void, failTitle: string, fallback: string): Promise<void> {
    if (state.busyId) return;
    set({ busyId: invite.id });
    try { await run(); onOk(); }
    catch (err) { d.notify(failTitle, d.errorMessage(err, fallback)); }
    finally { set({ busyId: null }); await load(); }
  }

  return {
    load,
    accept: (invite: GroupInvite) => act(invite, () => d.accept(invite.id), () => d.notify("Joined!", `You're now a member of ${invite.groupName}.`), "Couldn't accept invitation", "Couldn't accept this invitation. Try again."),
    decline: (invite: GroupInvite) => act(invite, () => d.decline(invite.id), () => undefined, "Couldn't decline invitation", "Couldn't decline this invitation. Try again."),
    getState: () => state,
  };
}

// When the card refreshes besides "when the screen is shown": the app returning to the foreground, and a link having been redeemed.
export function wireInvitesRefresh(d: {
  onAppState: (listener: (state: string) => void) => { remove: () => void };
  subscribeChanged: (listener: () => void) => () => void;
  load: () => void;
}): () => void {
  const appState = d.onAppState((s) => { if (s === "active") d.load(); });
  const changed = d.subscribeChanged(d.load);
  return () => { appState.remove(); changed(); };
}
