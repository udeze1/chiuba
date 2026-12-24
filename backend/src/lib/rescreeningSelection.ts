// FG-12 (founder-approved, 10 December 2026): which customers the sanctions re-screening job screens in one run. PURE: no database, no provider, no clock. The caller reads the facts; this ranks them.
//
// Rules (all tested in rescreening-selection.isolated.test.ts and fg12-rescreening-rotation.isolated.test.ts):
//  * customers with no name are NEVER candidates (they cannot be screened) and are counted, so they can never use a screening slot;
//  * customers genuinely screened inside the 30-day window are excluded BEFORE the per-run cap is applied;
//  * candidates are ranked: never screened first, then customers whose earlier history could not be read (kept distinct from never screened), then the oldest previous screening first,
//    with the user id as the final tie-break, so the order is deterministic and every customer is eventually reached;
//  * no more than "cap" are selected; "incomplete" is true while more candidates remain.

export type EligibleCustomer = { userId: string; fullName: string | null; dateOfBirth: string | null };

export type RescreeningPlanInput = {
  eligible: readonly EligibleCustomer[];
  /** Customers with a GENUINE screening inside the 30-day window (the caller applies the genuine-provider rule). */
  recentlyScreened: ReadonlySet<string>;
  /** The latest GENUINE screening time (ISO) of each candidate that has one. A customer absent from this map and not in "unreadable" has never been genuinely screened. */
  lastGenuineCheck: ReadonlyMap<string, string>;
  /** Candidates whose earlier history could not be read. */
  unreadable: ReadonlySet<string>;
  cap: number;
};

export type RescreeningPlan = {
  selected: EligibleCustomer[];
  /** Every ranked candidate (before the cap). */
  candidateCount: number;
  skippedNoName: number;
  /** Candidates (anywhere in the ranking) whose history could not be read. */
  unreadableCount: number;
  incomplete: boolean;
};

const rankOf = (id: string, last: ReadonlyMap<string, string>, unreadable: ReadonlySet<string>): 0 | 1 | 2 => (unreadable.has(id) ? 1 : last.has(id) ? 2 : 0);
const timeOf = (iso: string | undefined): number => { const t = iso ? Date.parse(iso) : NaN; return Number.isNaN(t) ? 0 : t; };

export function planRescreening(input: RescreeningPlanInput): RescreeningPlan {
  const seen = new Set<string>();
  let skippedNoName = 0;
  const candidates: EligibleCustomer[] = [];
  for (const c of input.eligible) {
    if (seen.has(c.userId)) continue;
    seen.add(c.userId);
    if (!c.fullName || !c.fullName.trim()) { skippedNoName += 1; continue; }
    if (input.recentlyScreened.has(c.userId)) continue;
    candidates.push(c);
  }
  const ranked = [...candidates].sort((a, b) => {
    const ra = rankOf(a.userId, input.lastGenuineCheck, input.unreadable), rb = rankOf(b.userId, input.lastGenuineCheck, input.unreadable);
    if (ra !== rb) return ra - rb;
    if (ra === 2) { const d = timeOf(input.lastGenuineCheck.get(a.userId)) - timeOf(input.lastGenuineCheck.get(b.userId)); if (d !== 0) return d; }
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });
  const cap = Math.max(0, Math.floor(input.cap));
  return {
    selected: ranked.slice(0, cap),
    candidateCount: ranked.length,
    skippedNoName,
    unreadableCount: ranked.filter(c => input.unreadable.has(c.userId)).length,
    incomplete: ranked.length > cap,
  };
}
