// Mock data for Group Management (Phase 1) — see docs/GROUP_MANAGEMENT_MODEL.md.
// UI-only for now; the real backend endpoints exist (groups.ts) but aren't
// wired to these screens yet.

export type GroupCycleStatus = "forming" | "active";

// "Ogbete Market Traders" already has completed payout weeks in
// groupSavingsData.ts, so it's mocked as active here — meaning financial
// settings are locked and leave/dissolve are blocked, which is the
// interesting state to demo (the forming/unlocked state is trivial).
export const GROUP_CYCLE_STATUS: Record<string, GroupCycleStatus> = {
  "1": "active",
  "2": "forming",
  "3": "forming",
};

export interface OutgoingInvite {
  id: string;
  phoneNumber: string;
  invitedAt: string;
}

export const OUTGOING_INVITES: Record<string, OutgoingInvite[]> = {
  "1": [
    { id: "oi1", phoneNumber: "+234 802 345 6789", invitedAt: "Mar 6, 2026" },
  ],
  "2": [],
  "3": [],
};

export interface PendingInvite {
  id: string;
  groupId: string;
  groupName: string;
  location: string;
  contributionAmount: number;
  frequency: "week" | "month";
  invitedByName: string;
}

export const PENDING_INVITES: PendingInvite[] = [
  {
    id: "inv1",
    groupId: "2",
    groupName: "Aba Tailors Association",
    location: "Aba, Abia State",
    contributionAmount: 3000,
    frequency: "week",
    invitedByName: "Kalu B.",
  },
];
