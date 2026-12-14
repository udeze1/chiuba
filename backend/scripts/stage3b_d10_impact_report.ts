// Stage 3B D10: READ-ONLY impact report. OFFLINE: it reads two JSON exports (obligation events, members+groups) that were produced by SELECT-only queries against Chiuba-dev
// (pjvspgmciblnmmulkena) and runs the real classifier / resolver / decision functions over them. It opens NO database connection, writes NOTHING except the report on stdout,
// and enables no switch. Usage: ts-node scripts/stage3b_d10_impact_report.ts <events.json> <members.json>
process.env.SUPABASE_URL = process.env.SUPABASE_URL || "http://127.0.0.1:9";           // never contacted: no loader is called
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "offline-report-no-network";
process.env.VFD_MOCK_MODE = "true";
import fs from "node:fs";
import { classifyAll, type ObligationEventRow, type ClassifiedObligation } from "../src/lib/obligationClassification";
import { resolveObligations, type ResolvedObligations } from "../src/lib/obligationResolver";
import { decideFromResolved, effectiveCountersFromResolved } from "../src/lib/obligationAssessment";

type M = { member_id: string; group_id: string; user_id: string; status: string; made: number; missed: number; consecutive_missed: number; consecutive_on_time: number; is_test: boolean; group_status: string; g_made: number; g_missed: number };
const read = (p: string) => JSON.parse(fs.readFileSync(p, "utf8"));
const events: ObligationEventRow[] = read(process.argv[2]); const members: M[] = read(process.argv[3]);
const key = (g: string, u: string) => `${g}:${u}`;

const byMember = new Map<string, ObligationEventRow[]>();
for (const e of events) { const k = key(e.group_id, e.user_id); (byMember.get(k) ?? byMember.set(k, []).get(k)!).push(e); }
const classifiedByMember = new Map<string, ClassifiedObligation[]>();
for (const [k, rows] of byMember) classifiedByMember.set(k, classifyAll(rows, []));   // exemptions: 0 rows exist on Chiuba-dev (verified separately)

type Row = { m: M; r: ResolvedObligations; eff: ReturnType<typeof effectiveCountersFromResolved>; cls: ClassifiedObligation[] };
const rows: Row[] = members.map(m => {
  const cls = classifiedByMember.get(key(m.group_id, m.user_id)) ?? [];
  const r = resolveObligations({ counters: { made: m.made, missed: m.missed, consecutiveMissed: m.consecutive_missed }, evidence: cls });
  return { m, r, eff: effectiveCountersFromResolved(r, { made: m.made, missed: m.missed, consecutiveMissed: m.consecutive_missed }), cls };
});

const pct = (a: number, b: number) => (b === 0 ? "n/a" : `${((100 * a) / b).toFixed(1)}%`);
const rate = (made: number, missed: number): number | null => (made + missed > 0 ? made / (made + missed) : null);

function section(title: string, subset: Row[]) {
  const out: string[] = []; const P = (s = "") => out.push(s);
  const active = subset.filter(x => x.m.status === "active");
  P(`### ${title}`); P();
  P(`Members: ${subset.length} (active ${active.length}); groups: ${new Set(subset.map(x => x.m.group_id)).size}.`); P();

  // sources and sufficiency
  const src = (f: (x: Row) => boolean) => subset.filter(f).length;
  P("**Resolver source and evidence sufficiency (all members)**"); P();
  P("| Measure | Members | Share |"); P("|---|---|---|");
  const rowsT: [string, number][] = [
    ["source = evidence", src(x => x.r.source === "evidence")], ["source = counters", src(x => x.r.source === "counters")], ["source = unavailable", src(x => x.r.source === "unavailable")],
    ["evidence meets the 3-decided floor", src(x => x.r.sufficiency.meetsFloor)],
    ["evidence has obligations but ALL baseline-only (no live-backed event)", src(x => x.r.sufficiency.evidenceObligations > 0 && x.r.sufficiency.liveBacked === 0)],
    ["evidence has any live-backed obligation", src(x => x.r.sufficiency.liveBacked > 0)],
    ["no evidence rows at all", src(x => x.r.sufficiency.evidenceObligations === 0)],
    ["reason: evidence_incomplete (counters hold more misses than the evidence)", src(x => /evidence_incomplete/.test(x.r.reason))],
    ["reason: evidence corroborated by counters", src(x => x.r.reason === "evidence_corroborated_by_counters")],
    ["reason: evidence knows MORE misses than the counters", src(x => x.r.reason === "evidence_knows_more_misses_than_the_counters")],
    ["members with a recovered obligation (kept as an original miss)", src(x => x.r.obligations !== null && x.r.obligations.recovered > 0)],
    ["members with an exempted miss", src(x => x.r.obligations !== null && x.r.obligations.exemptedDefaults > 0)],
  ];
  for (const [l, n] of rowsT) P(`| ${l} | ${n} | ${pct(n, subset.length)} |`);
  P();

  // decisions
  P("**Decisions: legacy versus evidence-based (active members)**"); P();
  P("| Consumer | Legacy yes | Resolver yes | Resolver unknown | Outcome changes | Direction of change |"); P("|---|---|---|---|---|---|");
  const dec = (name: "removal" | "promotion" | "early_payout", legacy: (m: M) => boolean) => {
    let ly = 0, ry = 0, ru = 0, ch = 0, toYes = 0, toNo = 0;
    for (const x of active) {
      const l = legacy(x.m); const d = decideFromResolved(name, x.r, { legacyAdverse: l }).decision;
      if (l) ly++; if (d === "yes") ry++; if (d === "unknown") ru++;
      if (d !== "unknown" && (d === "yes") !== l) { ch++; if (d === "yes") toYes++; else toNo++; }
    }
    P(`| ${name} | ${ly} | ${ry} | ${ru} | ${ch} | ${toYes} newly adverse / ${toNo} newly cleared |`);
  };
  dec("removal", m => m.consecutive_missed >= 2);
  dec("promotion", m => m.missed > 0);
  dec("early_payout", m => m.made < 2 || m.missed > 0);
  P();

  // score consumers
  let beh = 0, behDiff = 0, behMax = 0, behSum = 0;
  for (const x of active) { const a = rate(x.m.made, x.m.missed), b = rate(x.eff.made, x.eff.missed); if (a === null && b === null) continue; beh++; if (a === null || b === null || Math.abs(a - b) > 1e-9) { behDiff++; const d = a === null || b === null ? 1 : Math.abs(a - b); behSum += d; behMax = Math.max(behMax, d); } }
  P(`**Group Behaviour contribution input (lifetime success rate = made / (made + missed))**: ${beh} active members have any history; the rate changes for ${behDiff} (${pct(behDiff, beh)}); mean absolute change among those ${behDiff ? (behSum / behDiff).toFixed(3) : "n/a"}, largest ${behMax.toFixed(3)}.`); P();

  const groups = new Map<string, Row[]>(); for (const x of subset) (groups.get(x.m.group_id) ?? groups.set(x.m.group_id, []).get(x.m.group_id)!).push(x);
  let gh = 0, ghDiff = 0, ghMax = 0, rankGroups = 0, rankChanged = 0;
  for (const [, list] of groups) {
    const lm = list.reduce((s, x) => s + x.m.made, 0), lx = list.reduce((s, x) => s + x.m.missed, 0);
    const useEv = list.some(x => x.eff.source === "evidence");
    const em = useEv ? list.reduce((s, x) => s + x.eff.made, 0) : lm, ex = useEv ? list.reduce((s, x) => s + x.eff.missed, 0) : lx;
    const a = rate(lm, lx), b = rate(em, ex);
    if (a !== null || b !== null) { gh++; if (a === null || b === null || Math.abs(a - b) > 1e-9) { ghDiff++; ghMax = Math.max(ghMax, a === null || b === null ? 1 : Math.abs(a - b)); } }
    // ranking: ONLY the two counter-fed criteria (consistency, completed history). Behaviour score, Trust band and the seeded draw are not in this export, so this is a LOWER BOUND of rank changes.
    const act = list.filter(x => x.m.status === "active"); if (act.length < 2) continue;
    const ord = (f: (x: Row) => [number, number]) => act.map(x => ({ id: x.m.user_id, k: f(x) })).sort((p, q) => q.k[0] - p.k[0] || q.k[1] - p.k[1] || (p.id < q.id ? -1 : 1)).map(x => x.id).join(",");
    const legacyOrd = ord(x => [rate(x.m.made, x.m.missed) ?? 0.5, x.m.made]); const evOrd = ord(x => [rate(x.eff.made, x.eff.missed) ?? 0.5, x.eff.made]);
    rankGroups++; if (legacyOrd !== evOrd) rankChanged++;
  }
  P(`**Group Health completion rate (group made / (made + missed))**: ${gh} groups have any history; the rate changes for ${ghDiff} (${pct(ghDiff, gh)}); largest change ${ghMax.toFixed(3)}. Legacy uses the group-level counters; the evidence figure is the sum of its members' resolver-effective counts (used only if at least one member has usable evidence).`); P();
  P(`**Ranking (partial)**: ${rankGroups} groups with 2+ active members; the order by the two counter-fed criteria (consistency, completed history) changes in ${rankChanged} (${pct(rankChanged, rankGroups)}). Group Behaviour score, Trust band and the seeded draw are not part of this export, so the true number of changed payout orders can only be equal or higher.`); P();

  // denominator (D4)
  let dnDiff = 0, dnN = 0, recov = 0;
  for (const x of subset) { if (x.r.source !== "evidence") continue; dnN++; const legacyAttempts = x.m.made + x.m.missed; if (legacyAttempts !== x.r.obligations!.decided) dnDiff++; recov += x.r.obligations!.recovered; }
  P(`**D4 denominator (unique obligations vs attempts)**: of ${dnN} members whose source is evidence, ${dnDiff} have a legacy attempts figure (made + missed) different from the number of unique decided obligations; ${recov} recovered obligations are counted once (they would count twice as attempts).`); P();
  return out.join("\n");
}

const nonTest = rows.filter(x => !x.m.is_test), test = rows.filter(x => x.m.is_test);
const baselineOnlyAll = events.filter(e => e.provenance === "baseline").length;
const live = events.filter(e => e.provenance !== "baseline");
const datedMissed = events.filter(e => e.event_type === "missed" && e.provenance !== "baseline").length;
const datedRecovered = events.filter(e => e.event_type === "recovered" && e.provenance !== "baseline").length;

console.log(`# Stage 3B — D10 read-only impact report (Chiuba-dev, ${new Date().toISOString().slice(0, 10)})\n`);
console.log(`*Read-only. Source: SELECT-only exports from Chiuba-dev (\`pjvspgmciblnmmulkena\`) of \`group_obligation_events\`, \`group_members\` and \`groups\`; analysed offline with the real classifier, resolver and decision functions (\`backend/scripts/stage3b_d10_impact_report.ts\`). No data was written, no fixture created, no switch enabled. Exemptions: 0 rows exist on Chiuba-dev.*\n`);
console.log(`## The I-16 limitation (read this first)\n`);
console.log(`The Chiuba-dev evidence log holds **${events.length}** events: **${baselineOnlyAll} baseline** (a status snapshot taken at installation: the obligation's status is known, *when it happened is not*), **${live.length} live** (${live.map(e => e.event_type).join(", ") || "none"}). **Dated missed events: ${datedMissed}. Dated recovered events: ${datedRecovered}.** So for almost every historical record the evidence can say *what the status was at the snapshot* but not *when a miss or recovery occurred*, nor whether a payment was a recovery after a miss. This report therefore **cannot establish that counters and evidence are equivalent** and does not infer missing history. Differences below are *measured disagreements between two incomplete views*, not proof that either is right.\n`);
console.log(`Also: ${members.filter(m => m.is_test).length} of ${members.length} memberships belong to \`ZZ_TEST_*\` fixture groups. The first table is the realistic population (non-test); the second is shown only because it is where almost all the data is.\n`);
console.log(section("Non-test groups (real-looking population)", nonTest));
console.log(section("Test-fixture groups (ZZ_TEST_*)", test));
console.log(section("All groups", rows));
console.log(`## What this does and does not show\n`);
console.log(`* **Does show:** which members/groups each switch *would* affect today, and by how much, on the data that exists.\n* **Does not show:** correctness of either side, or equivalence. Baseline-only evidence has no dated misses; a member whose counter says "missed 1" and whose snapshot says "missed" is corroboration of *status*, not of *history*.\n* **Resolver safeguards visible above:** where counters hold more misses than the evidence, the counters win (nothing is lost); where there is no evidence the result is counters or unavailable, never clean.\n* **Unknown stays unknown:** "resolver unknown" in the decisions table = promotion/removal not taken on nothing.\n`);
