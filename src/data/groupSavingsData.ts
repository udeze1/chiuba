export interface GroupMember {
  id: string;
  name: string;
  initials: string;
  rating: number;
  cyclesCompleted: number;
  contributionStatus: "auto-debited" | "funded" | "upcoming" | "pending";
  payoutWeek?: number;
  role?: "leader" | "member";
}

export interface SavingsGroup {
  id: string;
  name: string;
  location: string;
  contribution: number;
  frequency: "week" | "month";
  totalMembers: number;
  currentMembers: number;
  type: "Rotational" | "Fixed";
  startDate: string;
  duration: number;
  rating: number;
  reviewCount: number;
  members: GroupMember[];
}

export interface PayoutScheduleItem {
  week: number;
  memberName: string;
  date: string;
  amount: number;
  completed: boolean;
  isCurrentUser: boolean;
}

export interface ActivityItem {
  id: string;
  type: "auto-debit" | "payout" | "joined" | "new-member";
  description: string;
  date: string;
  amount?: number;
}

export const AVAILABLE_GROUPS: SavingsGroup[] = [
  {
    id: "1",
    name: "Ogbete Market Traders",
    location: "Ogbete Main Market, Enugu",
    contribution: 5000,
    frequency: "week",
    totalMembers: 10,
    currentMembers: 8,
    type: "Rotational",
    startDate: "Feb 15, 2026",
    duration: 10,
    rating: 4.8,
    reviewCount: 86,
    members: [
      { id: "m1", name: "Mama Ngozi", initials: "MN", rating: 4.9, cyclesCompleted: 3, contributionStatus: "auto-debited", payoutWeek: 1 },
      { id: "m2", name: "Chidi Okoro", initials: "CO", rating: 4.8, cyclesCompleted: 2, contributionStatus: "auto-debited", payoutWeek: 2 },
      { id: "m3", name: "Adaeze U.", initials: "AU", rating: 4.9, cyclesCompleted: 1, contributionStatus: "funded", payoutWeek: 3 },
      { id: "m4", name: "Chidi T.", initials: "CT", rating: 4.7, cyclesCompleted: 2, contributionStatus: "auto-debited", payoutWeek: 4 },
      { id: "m5", name: "Ngozi O.", initials: "NO", rating: 4.8, cyclesCompleted: 1, contributionStatus: "auto-debited", payoutWeek: 5 },
      { id: "m6", name: "Ada M.", initials: "AM", rating: 4.6, cyclesCompleted: 1, contributionStatus: "funded", payoutWeek: 6 },
      { id: "m7", name: "Emeka K.", initials: "EK", rating: 4.9, cyclesCompleted: 2, contributionStatus: "auto-debited", payoutWeek: 9 },
      { id: "m8", name: "Ifeoma A.", initials: "IA", rating: 4.7, cyclesCompleted: 1, contributionStatus: "auto-debited", payoutWeek: 10 },
    ],
  },
  {
    id: "2",
    name: "Aba Tailors Association",
    location: "Aba, Abia State",
    contribution: 3000,
    frequency: "week",
    totalMembers: 10,
    currentMembers: 9,
    type: "Rotational",
    startDate: "Feb 20, 2026",
    duration: 10,
    rating: 4.6,
    reviewCount: 42,
    members: [
      { id: "m9", name: "Kalu B.", initials: "KB", rating: 4.5, cyclesCompleted: 1, contributionStatus: "auto-debited", payoutWeek: 1 },
      { id: "m10", name: "Nneka D.", initials: "ND", rating: 4.7, cyclesCompleted: 2, contributionStatus: "funded", payoutWeek: 2 },
    ],
  },
  {
    id: "3",
    name: "Ikotun Business Circle",
    location: "Ikotun, Lagos State",
    contribution: 10000,
    frequency: "week",
    totalMembers: 10,
    currentMembers: 6,
    type: "Rotational",
    startDate: "Mar 1, 2026",
    duration: 10,
    rating: 4.9,
    reviewCount: 124,
    members: [
      { id: "m11", name: "Tunde A.", initials: "TA", rating: 4.9, cyclesCompleted: 4, contributionStatus: "auto-debited", payoutWeek: 1 },
    ],
  },
];

export const PAYOUT_SCHEDULE: PayoutScheduleItem[] = [
  { week: 1, memberName: "Chidi T.", date: "Feb 15", amount: 50000, completed: true, isCurrentUser: false },
  { week: 2, memberName: "Ngozi O.", date: "Feb 22", amount: 50000, completed: true, isCurrentUser: false },
  { week: 3, memberName: "Ada M.", date: "Mar 1", amount: 50000, completed: true, isCurrentUser: false },
  { week: 4, memberName: "Mama Ngozi", date: "Mar 8", amount: 50000, completed: false, isCurrentUser: false },
  { week: 5, memberName: "Chidi O.", date: "Mar 15", amount: 50000, completed: false, isCurrentUser: false },
  { week: 6, memberName: "Adaeze U.", date: "Mar 22", amount: 50000, completed: false, isCurrentUser: false },
  { week: 7, memberName: "Blessing U.", date: "Mar 29", amount: 50000, completed: false, isCurrentUser: false },
  { week: 8, memberName: "You", date: "Mar 31", amount: 50000, completed: false, isCurrentUser: true },
  { week: 9, memberName: "Emeka K.", date: "Apr 7", amount: 50000, completed: false, isCurrentUser: false },
  { week: 10, memberName: "Ifeoma A.", date: "Apr 14", amount: 50000, completed: false, isCurrentUser: false },
];

export const RECENT_ACTIVITY: ActivityItem[] = [
  { id: "a1", type: "auto-debit", description: "₦5,000 auto-debited (Week 3)", date: "Mar 1, 2026", amount: 5000 },
  { id: "a2", type: "payout", description: "₦50,000 paid out to Ada M.", date: "Mar 1, 2026", amount: 50000 },
  { id: "a3", type: "auto-debit", description: "₦5,000 auto-debited (Week 2)", date: "Feb 22, 2026", amount: 5000 },
  { id: "a4", type: "auto-debit", description: "₦5,000 auto-debited (Week 1)", date: "Feb 15, 2026", amount: 5000 },
  { id: "a5", type: "joined", description: "You joined the group", date: "Feb 10, 2026" },
];

export const WALLET_BALANCE = 12500;

export const FILTER_CHIPS = ["Near Me", "Market", "Business", "Goals"];
