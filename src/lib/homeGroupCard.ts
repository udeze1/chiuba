// The Home screen group card: which group to show, and what to say about it.
// Display only. It never decides whether money may move (POST /groups/contribute does that).
// No imports and no clock of its own: the request function and `now` are passed in.

export type CycleStatus = "paid" | "processing" | "due" | "grace" | "overdue" | "not_started";

const CYCLE_STATUSES: readonly string[] = ["paid", "processing", "due", "grace", "overdue", "not_started"];

// Only the fields the card shows. Everything else in the server's answers (scores included) is dropped on arrival.
export type HomeGroup = {
  groupId: string;
  name: string;
  status: "active" | "forming";
  contributionAmount: number;
  round: number;
  totalRounds: number;
};

export type MyCycle = { cycle: number | null; dueDate: string | null; status: CycleStatus };

export type ScheduleRow = { cycle: number; dueDate: string; payoutRecipientName: string | null; isCurrentUser: boolean };

export type HomeGroupEntry = {
  group: HomeGroup;
  cycle: MyCycle | null; // null for a forming group: it has no cycle yet
  schedule: ScheduleRow[] | null; // null when it was not needed or could not be read
};

export type HomeGroupData = { groupCount: number; shown: HomeGroupEntry | null };

export type HomeGroupCardModel =
  | { kind: "intro" }
  | {
      kind: "group";
      groupId: string;
      name: string;
      roundLine: string | null;
      amountLine: string | null;
      detailLine: string | null;
      paid: boolean;
      nextDueLine: string | null;
      canContribute: boolean;
      showSeeAll: boolean;
    };

type MyGroupsResponse = {
  groups?: {
    groupId: string;
    name: string;
    status: string;
    contributionAmount: number;
    currentCycle: number;
    cycleInRotation?: number;
    totalCyclesPlanned: number;
  }[];
};

export type Get = <T>(path: string) => Promise<T>;

// ── Days, in Africa/Lagos ────────────────────────────────────────────────────
// Lagos is UTC+1 all year (no daylight saving), so a fixed shift is exact and does not rely on the phone's time zone or Intl support.
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const timeOf = (iso: string | null | undefined): number => (iso ? new Date(iso).getTime() : Number.NaN);
const lagosDayNumber = (ms: number): number => Math.floor((ms + LAGOS_OFFSET_MS) / DAY_MS);

/** "today", "tomorrow", a weekday for the five days after that, otherwise "14 Mar" (past days too). Null if there is no usable date. */
export function dayWords(iso: string | null, now: Date): string | null {
  const ms = timeOf(iso);
  if (Number.isNaN(ms)) return null;
  const ahead = lagosDayNumber(ms) - lagosDayNumber(now.getTime());
  if (ahead === 0) return "today";
  if (ahead === 1) return "tomorrow";
  const lagos = new Date(ms + LAGOS_OFFSET_MS);
  if (ahead > 1 && ahead < 7) return WEEKDAYS[lagos.getUTCDay()];
  return `${lagos.getUTCDate()} ${MONTHS[lagos.getUTCMonth()]}`;
}

const naira = (amount: number): string => `₦${amount.toLocaleString("en-NG")}`;

const scheduleRow = (entry: HomeGroupEntry, offset: number): ScheduleRow | undefined => {
  const current = entry.cycle?.cycle;
  if (current === null || current === undefined) return undefined;
  return entry.schedule?.find((row) => row.cycle === current + offset);
};

// ── Which group ──────────────────────────────────────────────────────────────
// Lower number = shown first: overdue, due or in grace, processing, paid, active but not started, forming.
function attentionRank(entry: HomeGroupEntry): number {
  if (!entry.cycle) return 5;
  switch (entry.cycle.status) {
    case "overdue": return 0;
    case "due":
    case "grace": return 1;
    case "processing": return 2;
    case "paid": return 3;
    default: return 4;
  }
}

// Within one rank the earliest date wins. For paid groups that is the NEXT cycle's due date; unknown dates go last.
function sortDate(entry: HomeGroupEntry): number {
  const iso = entry.cycle?.status === "paid" ? scheduleRow(entry, 1)?.dueDate : entry.cycle?.dueDate;
  const ms = timeOf(iso);
  return Number.isNaN(ms) ? Number.MAX_SAFE_INTEGER : ms;
}

export function chooseGroup(entries: HomeGroupEntry[]): HomeGroupEntry | null {
  const sorted = [...entries].sort((a, b) => attentionRank(a) - attentionRank(b) || sortDate(a) - sortDate(b));
  return sorted[0] ?? null;
}

// ── Loading ──────────────────────────────────────────────────────────────────
// Rejects when the groups or any cycle status cannot be read: a failure must never look like "you have no group".
// The schedule only adds the recipient's name and the next date, so a failed schedule just leaves those lines out.
export async function loadHomeGroupData(get: Get): Promise<HomeGroupData> {
  const mine = await get<MyGroupsResponse>("/groups/mine");
  if (!Array.isArray(mine?.groups)) throw new Error("Unexpected answer from /groups/mine");
  // The server answers "unknown" when it could not read a group's own row: that is a failed load, not a finished group.
  if (mine.groups.some((g) => g.status === "unknown")) throw new Error("Group details unavailable");

  const groups: HomeGroup[] = mine.groups
    .filter((g) => g.status === "active" || g.status === "forming")
    .map((g) => ({
      groupId: g.groupId,
      name: g.name,
      status: g.status as HomeGroup["status"],
      contributionAmount: Number(g.contributionAmount),
      round: g.cycleInRotation ?? g.currentCycle,
      totalRounds: g.totalCyclesPlanned,
    }));

  const entries: HomeGroupEntry[] = await Promise.all(
    groups.map(async (group): Promise<HomeGroupEntry> => {
      if (group.status !== "active") return { group, cycle: null, schedule: null };
      const res = await get<MyCycle>(`/groups/${group.groupId}/my-cycle-status`);
      if (!CYCLE_STATUSES.includes(res?.status)) throw new Error("Unexpected cycle status");
      return { group, cycle: { cycle: res.cycle, dueDate: res.dueDate, status: res.status }, schedule: null };
    }),
  );

  const first = chooseGroup(entries);
  if (!first) return { groupCount: 0, shown: null };

  const status = first.cycle?.status;
  if (status !== "due" && status !== "grace" && status !== "overdue" && status !== "paid") {
    return { groupCount: entries.length, shown: first };
  }

  // Normally only the shown group's schedule is read. When everything is paid, "earliest next due date" can only be
  // known from the schedules, so each paid group's schedule is read to choose between them.
  const candidates = status === "paid" ? entries.filter((e) => e.cycle?.status === "paid") : [first];
  const withSchedules = await Promise.all(
    candidates.map(async (entry): Promise<HomeGroupEntry> => {
      try {
        const res = await get<{ schedule?: ScheduleRow[] }>(`/groups/${entry.group.groupId}/schedule`);
        if (!Array.isArray(res?.schedule)) return entry;
        return {
          ...entry,
          schedule: res.schedule.map((r) => ({
            cycle: r.cycle,
            dueDate: r.dueDate,
            payoutRecipientName: r.payoutRecipientName,
            isCurrentUser: r.isCurrentUser,
          })),
        };
      } catch {
        return entry;
      }
    }),
  );

  return { groupCount: entries.length, shown: chooseGroup(withSchedules) };
}

// ── What the card says ───────────────────────────────────────────────────────
export function buildHomeGroupCard(data: HomeGroupData, now: Date): HomeGroupCardModel {
  const entry = data.shown;
  if (!entry) return { kind: "intro" };

  const { group, cycle } = entry;
  const model: Extract<HomeGroupCardModel, { kind: "group" }> = {
    kind: "group",
    groupId: group.groupId,
    name: group.name,
    roundLine: null,
    amountLine: null,
    detailLine: null,
    paid: false,
    nextDueLine: null,
    canContribute: false,
    showSeeAll: data.groupCount > 1,
  };

  if (!cycle) return { ...model, detailLine: "Getting ready" };
  if (cycle.status === "not_started") return model;
  if (cycle.status === "processing") return { ...model, detailLine: "Payment processing" };

  if (cycle.status === "paid") {
    const next = dayWords(scheduleRow(entry, 1)?.dueDate ?? null, now);
    return { ...model, detailLine: "Paid for this round", paid: true, nextDueLine: next ? `Next due: ${next}` : null };
  }

  const current = scheduleRow(entry, 0);
  const recipient = current?.isCurrentUser
    ? "You receive this round"
    : current?.payoutRecipientName
      ? `${current.payoutRecipientName} receives this round`
      : null;
  const amount = naira(group.contributionAmount);
  const day = dayWords(cycle.dueDate, now);

  return {
    ...model,
    roundLine: group.round > 0 && group.totalRounds > 0 ? `Round ${group.round} of ${group.totalRounds}` : null,
    // During grace the card still says "due"; "Overdue" appears only once grace has ended.
    amountLine: cycle.status === "overdue" ? `${amount} · Overdue` : day ? `${amount} due ${day}` : `${amount} due`,
    detailLine: recipient,
    canContribute: true,
  };
}
