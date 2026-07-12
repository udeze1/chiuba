// Mock data for the Group Leader Dashboard MVP — mirrors the real workflow
// agreed for the backend (due date passes → automated reminder → still
// unpaid after grace period → escalated to the leader's queue → removed
// automatically once paid). No backend wiring exists yet (depends on
// due-date/overdue detection, not yet built) — this is UI-only, ready to
// connect once that lands.
//
// Only members who are STILL unpaid after the full reminder workflow ever
// appear here — a member who was just reminded and is within the grace
// period does not need the leader yet, so is never added to this queue.

export interface ActionQueueMember {
  id: string;
  name: string;
  initials: string;
  phoneNumber: string;
  amountOwed: number;
  dueDate: string;
  daysOverdue: number;
  reminderSentAt: string;
}

export interface MemberHistoryEntry {
  cycle: number;
  date: string;
  status: "paid_on_time" | "paid_late" | "missed";
  amount: number;
}

export interface MemberHistorySummary {
  memberId: string;
  totalContributions: number;
  missedCount: number;
  consecutiveOnTime: number;
  history: MemberHistoryEntry[];
}

// Mock only — real check will be `group_members.role === "leader"` for the
// logged-in user against this specific group.
export const CURRENT_USER_IS_GROUP_LEADER: Record<string, boolean> = {
  "1": true,  // Ogbete Market Traders — current user leads this one
  "2": false,
  "3": false,
};

export const ACTION_QUEUE: Record<string, ActionQueueMember[]> = {
  "1": [
    {
      id: "m7",
      name: "Emeka K.",
      initials: "EK",
      phoneNumber: "+2348023456789",
      amountOwed: 5000,
      dueDate: "Mar 1, 2026",
      daysOverdue: 9,
      reminderSentAt: "Mar 3, 2026",
    },
    {
      id: "m8",
      name: "Ifeoma A.",
      initials: "IA",
      phoneNumber: "+2348012345678",
      amountOwed: 5000,
      dueDate: "Mar 5, 2026",
      daysOverdue: 4,
      reminderSentAt: "Mar 7, 2026",
    },
  ],
  "2": [],
  "3": [],
};

export const MEMBER_HISTORY: Record<string, MemberHistorySummary> = {
  m7: {
    memberId: "m7",
    totalContributions: 6,
    missedCount: 1,
    consecutiveOnTime: 0,
    history: [
      { cycle: 7, date: "Mar 1, 2026", status: "missed", amount: 5000 },
      { cycle: 6, date: "Feb 22, 2026", status: "paid_on_time", amount: 5000 },
      { cycle: 5, date: "Feb 15, 2026", status: "paid_on_time", amount: 5000 },
      { cycle: 4, date: "Feb 8, 2026", status: "paid_late", amount: 5000 },
      { cycle: 3, date: "Feb 1, 2026", status: "paid_on_time", amount: 5000 },
    ],
  },
  m8: {
    memberId: "m8",
    totalContributions: 7,
    missedCount: 0,
    consecutiveOnTime: 6,
    history: [
      { cycle: 7, date: "Mar 5, 2026", status: "paid_late", amount: 5000 },
      { cycle: 6, date: "Feb 22, 2026", status: "paid_on_time", amount: 5000 },
      { cycle: 5, date: "Feb 15, 2026", status: "paid_on_time", amount: 5000 },
      { cycle: 4, date: "Feb 8, 2026", status: "paid_on_time", amount: 5000 },
      { cycle: 3, date: "Feb 1, 2026", status: "paid_on_time", amount: 5000 },
    ],
  },
};
