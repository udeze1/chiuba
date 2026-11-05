import crypto from "node:crypto";
import { supabase } from "./supabase";
import { classifyAll, loadObligationEvents, type ObligationEventRow, type ClassifiedObligation } from "./obligationClassification";
import { loadObligationExemptions } from "./obligationExemptions";
import { compareLegacyCounters } from "./legacyCounterComparison";
import { MIN_ASSESSABLE_OBLIGATIONS } from "./groupObligationEvidence";
import { RESOLVER_CONSUMERS, RESOLVER_SWITCH_ENV, obligationIdsNeedingExemptions, type ResolverConsumer } from "./obligationAssessment";

// Stage 3B Task 7: EVIDENCE-GATED, AUTOMATIC activation of the six obligation-intelligence consumers.
//
// PRINCIPLES (founder instruction): intelligence must not depend on manual intervention forever, but customer growth is only a REASON TO LOOK; the EVIDENCE decides. So:
//   * registration, a customer count, or the passing of time never makes a consumer ready - there is no count threshold and no timer anywhere in this module. Evaluation is triggered by new dated evidence
//     (or an operator) and is idempotent;
//   * each consumer has its OWN readiness evaluation and is activated or deactivated on its own; one consumer becoming ready never activates another;
//   * baseline-only snapshots cannot qualify: the evidence floor must be met on DATED (live-backed) obligations;
//   * anything missing, unreadable, ambiguous or too large FAILS CLOSED (not ready; an already-active consumer is deactivated on the next evaluation);
//   * every transition is recorded permanently (intelligence_activation_log, migration 20261104130000, NOT applied to Chiuba-dev): reason, every condition, the qualifying evidence, the evidence period,
//     the implementation version, a time - and the database lets only one evaluator move a consumer from a given state (compare-and-set);
//   * the mechanism is behind its OWN master switch (INTELLIGENCE_AUTO_ACTIVATION), default OFF. While it is OFF nothing is recorded and nothing activates: evaluation is report-only.
//     The six per-consumer env switches remain the manual override: "true" forces on, "false" forces off (a kill switch that beats the recorded state).
// NO NEW NUMBERS: the only threshold used is the existing evidence floor MIN_ASSESSABLE_OBLIGATIONS (3 decided obligations), applied to DATED obligations only.

export const ACTIVATION_VERSION = "activation-v1";
export const ACTIVATION_MECHANISM_SWITCH = "INTELLIGENCE_AUTO_ACTIVATION";
/** An engineering memory guard, not a policy: a whole-log evaluation larger than this fails closed (it needs an aggregate query, which is a separate piece of work). */
export const MAX_EVALUATION_EVENTS = 250_000;
type Env = Record<string, string | undefined>;
export const isActivationMechanismEnabled = (env: Env = process.env) => env[ACTIVATION_MECHANISM_SWITCH] === "true";

// ── pure: facts -> readiness ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type MemberFact = {
  groupId: string; userId: string; groupActive: boolean; memberActive: boolean;
  counters: { made: number; missed: number; consecutiveMissed: number };
  decidedTotal: number; decidedDated: number;                   // decided obligations in total / of which RELIABLE and DATED: the first event is not a baseline snapshot AND the classification carries no uncertainty flag (validation problem, unknown time, in-flight payment)
  unexplainedDrift: string[];                                   // counter-versus-evidence disagreements that recovery/exemption/in-flight do not explain
};
export type ReadinessFacts = {
  asOf: string;
  readable: { events: boolean; exemptions: boolean; members: boolean; roles: boolean };
  members: MemberFact[];
  groups: { groupId: string; decidedDated: number }[];
  attribution: { recordHolders: string[]; confirmHolders: string[] };   // ACTIVE holders of the EXPLICIT key (a wildcard role holds none)
  evidencePeriod: { start: string | null; end: string | null };       // earliest / latest dated event
  datedEvents: number; baselineEvents: number;
};
export type Condition = { id: string; met: boolean; detail: string };
export type Readiness = { consumer: ResolverConsumer; ready: boolean; conditions: Condition[]; qualifying: Record<string, unknown>; evidencePeriod: ReadinessFacts["evidencePeriod"]; version: string; evidenceHash: string };

/** What each consumer acts on: the unit of evidence its readiness is judged on. */
export const CONSUMER_SCOPE: Record<ResolverConsumer, { unit: "member" | "group"; restrictsToActive: boolean; adverse: boolean; acts: string }> = {
  removal: { unit: "member", restrictsToActive: true, adverse: true, acts: "removes an active member after consecutive unrecovered personal defaults" },
  promotion: { unit: "member", restrictsToActive: true, adverse: true, acts: "promotes past a scheduled recipient who has a current unrecovered personal default" },
  early_payout: { unit: "member", restrictsToActive: true, adverse: true, acts: "restricts early payout for a current unrecovered default or too few fulfilled obligations" },
  ranking: { unit: "member", restrictsToActive: true, adverse: true, acts: "orders payout candidates using unique-obligation made/missed" },
  group_behavior: { unit: "member", restrictsToActive: false, adverse: false, acts: "scores a person's contribution behaviour across their groups" },
  group_health: { unit: "group", restrictsToActive: false, adverse: false, acts: "scores a group's completion rate from its members' unique obligations" },
};

const UNEXPLAINED = new Set(["counter_ahead_of_evidence", "counter_behind_evidence", "made_differs"]);   // the others (recovered/exempt/in-flight) are explained by the evidence itself

export function evaluateReadiness(consumer: ResolverConsumer, f: ReadinessFacts): Readiness {
  const spec = CONSUMER_SCOPE[consumer]; const c: Condition[] = [];
  const readable = f.readable.events && f.readable.exemptions && f.readable.members && f.readable.roles;
  c.push({ id: "integrity", met: readable, detail: readable ? "evidence log, exemptions, memberships and roles were all read in full" : `unreadable: ${Object.entries(f.readable).filter(([, v]) => !v).map(([k]) => k).join(", ")} (fail closed)` });

  // dated evidence floor: the existing floor, applied to DATED obligations only. Baseline-only snapshots never count.
  let unitsMeeting = 0; let unitsTotal = 0; let drift: string[] = [];
  if (spec.unit === "member") {
    const scope = f.members.filter(m => !spec.restrictsToActive || (m.groupActive && m.memberActive));
    unitsTotal = scope.length; unitsMeeting = scope.filter(m => m.decidedDated >= MIN_ASSESSABLE_OBLIGATIONS).length;
    drift = scope.filter(m => m.decidedDated > 0 && m.unexplainedDrift.length > 0).map(m => m.unexplainedDrift.join("+"));
  } else {
    unitsTotal = f.groups.length; unitsMeeting = f.groups.filter(g => g.decidedDated >= MIN_ASSESSABLE_OBLIGATIONS).length;
    const inGroups = new Set(f.groups.filter(g => g.decidedDated > 0).map(g => g.groupId));
    drift = f.members.filter(m => inGroups.has(m.groupId) && m.decidedDated > 0 && m.unexplainedDrift.length > 0).map(m => m.unexplainedDrift.join("+"));
  }
  c.push({ id: "dated_evidence_floor", met: unitsMeeting >= 1, detail: `${unitsMeeting} of ${unitsTotal} ${spec.unit}(s) have at least ${MIN_ASSESSABLE_OBLIGATIONS} decided, reliable DATED obligations (${f.datedEvents} dated and ${f.baselineEvents} baseline-snapshot events in the log; baseline snapshots never count)` });
  c.push({ id: "no_unexplained_counter_drift", met: drift.length === 0, detail: drift.length === 0 ? `the legacy counters and the dated evidence agree for every ${spec.unit} with dated evidence (or the difference is explained by recovery, exemption or an in-flight payment)` : `${drift.length} ${spec.unit}(s) where counters and dated evidence disagree without explanation (by kind: ${Object.entries(drift.flatMap(d => d.split("+")).reduce((a: Record<string, number>, k) => ({ ...a, [k]: (a[k] ?? 0) + 1 }), {})).map(([k, n]) => `${k} x${n}`).join(", ")}). Counts only: no person or group is named in this report.` });

  // attribution: the two-person rule needs two DIFFERENT people holding the EXPLICIT record and confirm keys (wildcards hold neither); the exemption path is how a non-member cause is excluded
  const distinct = new Set([...f.attribution.recordHolders, ...f.attribution.confirmHolders]);
  const attributionOk = f.attribution.recordHolders.length >= 1 && f.attribution.confirmHolders.length >= 1 && distinct.size >= 2 && f.attribution.recordHolders.some(r => f.attribution.confirmHolders.some(x => x !== r));
  c.push({ id: "attribution_roles_assigned", met: attributionOk, detail: `${f.attribution.recordHolders.length} active holder(s) of record_failure_cause, ${f.attribution.confirmHolders.length} of confirm_failure_attribution, ${distinct.size} distinct people (a recorder and a DIFFERENT confirmer are required; wildcard roles hold neither key)` });

  const ready = c.every(x => x.met);
  const qualifying = { unit: spec.unit, unitsMeetingFloor: unitsMeeting, unitsInScope: unitsTotal, floor: MIN_ASSESSABLE_OBLIGATIONS, datedEvents: f.datedEvents, baselineEvents: f.baselineEvents, recordHolders: f.attribution.recordHolders.length, confirmHolders: f.attribution.confirmHolders.length, adverse: spec.adverse, acts: spec.acts };
  const evidenceHash = crypto.createHash("sha256").update(JSON.stringify({ consumer, ready, conditions: c.map(x => [x.id, x.met]), qualifying, period: f.evidencePeriod, v: ACTIVATION_VERSION })).digest("hex");
  return { consumer, ready, conditions: c, qualifying, evidencePeriod: f.evidencePeriod, version: ACTIVATION_VERSION, evidenceHash };
}

/** Pure. Builds the facts from raw rows (no IO), so the same function serves the loader and the tests. */
export function buildReadinessFacts(i: {
  asOf: string; events: ObligationEventRow[]; exemptions: { obligation_id: string; cause: string; note: string; recorded_at: string }[];
  members: { group_id: string; user_id: string; status: string; made: number; missed: number; consecutive_missed: number }[]; groups: { id: string; status: string }[];
  recordHolders: string[]; confirmHolders: string[]; readable?: Partial<ReadinessFacts["readable"]>;
}): ReadinessFacts {
  const classified = classifyAll(i.events, i.exemptions);
  const byMember = new Map<string, ClassifiedObligation[]>();
  for (const o of classified) { const k = `${o.groupId}:${o.userId}`; const a = byMember.get(k); if (a) a.push(o); else byMember.set(k, [o]); }
  const groupStatus = new Map(i.groups.map(g => [g.id, g.status]));
  const members: MemberFact[] = i.members.map(m => {
    const obs = byMember.get(`${m.group_id}:${m.user_id}`) ?? [];
    // Stage 3B: only RELIABLE, DATED evidence counts toward readiness: not a baseline snapshot, and nothing uncertain about it. Every obligation row is already attributable (member, user, group and obligation ids are NOT NULL in the log).
    const decided = obs.filter(o => o.assessable); const dated = decided.filter(o => o.flags.length === 0);
    const cmp = compareLegacyCounters({ made: m.made, missed: m.missed, consecutiveMissed: m.consecutive_missed }, obs);
    return { groupId: m.group_id, userId: m.user_id, groupActive: groupStatus.get(m.group_id) === "active", memberActive: m.status === "active", counters: { made: m.made, missed: m.missed, consecutiveMissed: m.consecutive_missed },
      decidedTotal: decided.length, decidedDated: dated.length, unexplainedDrift: cmp.disagreements.map(d => d.code).filter(code => UNEXPLAINED.has(code)) };
  });
  const groupDated = new Map<string, number>();
  for (const m of members) groupDated.set(m.groupId, (groupDated.get(m.groupId) ?? 0) + m.decidedDated);
  const dated = i.events.filter(e => e.provenance !== "baseline"); const stamps = dated.map(e => e.occurred_at ?? e.due_at).filter((x): x is string => !!x).sort();
  return {
    asOf: i.asOf, readable: { events: true, exemptions: true, members: true, roles: true, ...(i.readable ?? {}) }, members,
    groups: [...groupDated].map(([groupId, decidedDated]) => ({ groupId, decidedDated })),
    attribution: { recordHolders: [...new Set(i.recordHolders)].sort(), confirmHolders: [...new Set(i.confirmHolders)].sort() },
    evidencePeriod: { start: stamps[0] ?? null, end: stamps[stamps.length - 1] ?? null }, datedEvents: dated.length, baselineEvents: i.events.length - dated.length,
  };
}

/** The facts to use when anything could not be read: every consumer is evaluated as NOT ready. */
export const unreadableFacts = (asOf: string, which: Partial<ReadinessFacts["readable"]>): ReadinessFacts => ({ asOf, readable: { events: false, exemptions: false, members: false, roles: false, ...which }, members: [], groups: [], attribution: { recordHolders: [], confirmHolders: [] }, evidencePeriod: { start: null, end: null }, datedEvents: 0, baselineEvents: 0 });

// ── IO: read-only loading (fails closed) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function loadReadinessFacts(now: Date = new Date()): Promise<ReadinessFacts> {
  const asOf = now.toISOString();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  let events: ObligationEventRow[];
  try { events = await loadObligationEvents({}, { throwIfMissing: true }); } catch { return unreadableFacts(asOf, {}); }
  if (events.length > MAX_EVALUATION_EVENTS) return unreadableFacts(asOf, {});
  let exemptions;
  try { exemptions = await loadObligationExemptions(obligationIdsNeedingExemptions(events)); } catch { return unreadableFacts(asOf, { events: true }); }
  const members: { group_id: string; user_id: string; status: string; made: number; missed: number; consecutive_missed: number }[] = []; let groups: { id: string; status: string }[] = [];
  try {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("group_members").select("group_id, user_id, status, total_contributions_made, total_contributions_missed, consecutive_missed_cycles").order("id", { ascending: true }).range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const r of data ?? []) members.push({ group_id: r.group_id, user_id: r.user_id, status: r.status, made: r.total_contributions_made ?? 0, missed: r.total_contributions_missed ?? 0, consecutive_missed: r.consecutive_missed_cycles ?? 0 });
      if ((data ?? []).length < 1000) break;
    }
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("groups").select("id, status").order("id", { ascending: true }).range(from, from + 999);
      if (error) throw new Error(error.message);
      groups = groups.concat(data ?? []); if ((data ?? []).length < 1000) break;
    }
  } catch { return unreadableFacts(asOf, { events: true, exemptions: true }); }
  let recordHolders: string[] = [], confirmHolders: string[] = [];
  try {
    const { data: roles, error: re } = await sb.from("admin_roles").select("id, permissions"); if (re) throw new Error(re.message);
    const { data: users, error: ue } = await sb.from("admin_users").select("user_id, role_id, is_active").eq("is_active", true); if (ue) throw new Error(ue.message);
    const roleOf = new Map((roles ?? []).map((r: { id: string; permissions: Record<string, unknown> }) => [r.id, r.permissions ?? {}]));
    for (const u of users ?? []) { const p = (roleOf.get(u.role_id) ?? {}) as Record<string, unknown>; if (p["record_failure_cause"] === true) recordHolders.push(u.user_id); if (p["confirm_failure_attribution"] === true) confirmHolders.push(u.user_id); }
  } catch { return unreadableFacts(asOf, { events: true, exemptions: true, members: true }); }
  return buildReadinessFacts({ asOf, events, exemptions, members, groups, recordHolders, confirmHolders });
}

// ── IO: the audit trail and the single-writer state ───────────────────────────────────────────────────────────────────────────────────────────────────
export type ActivationRow = { id: number; consumer: ResolverConsumer; decision: "activated" | "deactivated"; reason: string; decided_at: string; evaluation_key: string };
export async function currentActivation(consumer: ResolverConsumer): Promise<ActivationRow | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("intelligence_activation_log").select("id, consumer, decision, reason, decided_at, evaluation_key").eq("consumer", consumer).order("id", { ascending: false }).limit(1);
  if (error) { if (/does not exist|schema cache/i.test(error.message ?? "")) return null; throw new Error(error.message); }
  return ((data ?? [])[0] as ActivationRow | undefined) ?? null;
}

/** Is this consumer on? env "false" forces OFF (kill switch), env "true" forces ON (manual), otherwise ONLY if the mechanism is enabled AND the latest recorded decision is 'activated'. Any failure -> false. */
export async function isConsumerActive(consumer: ResolverConsumer, env: Env = process.env): Promise<boolean> {
  const v = env[RESOLVER_SWITCH_ENV[consumer]];
  if (v === "false") return false;
  if (v === "true") return true;
  if (!isActivationMechanismEnabled(env)) return false;           // default: no database read at all
  try { return (await currentActivation(consumer))?.decision === "activated"; } catch { return false; }
}

export type ApplyOutcome = { consumer: ResolverConsumer; outcome: "activated" | "deactivated" | "unchanged" | "report_only" | "raced" | "failed"; detail: string };
/** Records the transition (if any) implied by `r`. Idempotent (same evaluation = same row), concurrent-safe (compare-and-set in the database), fail-closed. Never records while the mechanism is OFF. */
export async function applyReadiness(r: Readiness, env: Env = process.env): Promise<ApplyOutcome> {
  const consumer = r.consumer;
  if (!isActivationMechanismEnabled(env)) return { consumer, outcome: "report_only", detail: "the activation mechanism is switched off: nothing is recorded and nothing activates" };
  let current: ActivationRow | null;
  try { current = await currentActivation(consumer); } catch (e) { return { consumer, outcome: "failed", detail: `could not read the current state (fail closed): ${(e as Error).message}` }; }
  const desired = r.ready ? "activated" : "deactivated";
  if ((current?.decision ?? "deactivated") === desired) return { consumer, outcome: "unchanged", detail: `already ${current?.decision ?? "inactive (never activated)"}` };
  const reason = r.ready ? "all readiness conditions are met on dated evidence" : `conditions no longer met: ${r.conditions.filter(c => !c.met).map(c => c.id).join(", ")}`;
  const key = crypto.createHash("sha256").update(`${consumer}|${desired}|${current?.id ?? "first"}|${r.evidenceHash}`).digest("hex");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).from("intelligence_activation_log").insert({
    consumer, decision: desired, reason, conditions: r.conditions, qualifying_evidence: r.qualifying, evidence_period_start: r.evidencePeriod.start, evidence_period_end: r.evidencePeriod.end,
    implementation_version: r.version, evaluation_key: key, previous_id: current?.id ?? null,
  });
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === "23505" || code === "40001") return { consumer, outcome: "raced", detail: "another evaluation recorded this transition first; nothing to do (re-read to see the result)" };
    return { consumer, outcome: "failed", detail: error.message };
  }
  return { consumer, outcome: desired, detail: reason };
}

// ── Evaluation record (Stage 3B Task 6; PROPOSED migration supabase/proposed/20261105100000_intelligence_activation_evaluations.sql, NOT applied) ───────────────────────────────────────────────────
// The transition log above stores only transitions. This stores EVERY evaluation (including "looked, not ready, nothing done") so the system is observable between transitions. It is behind its own
// default-OFF switch, FAIL-SOFT (a failed write is logged and changes nothing: not an evaluation, not a transition, not a decision) and idempotent (one row per consumer, result and UTC day).
// Counts and explanations only: the table refuses any UUID, so no person or group can be named.
export const EVALUATION_LOG_SWITCH = "INTELLIGENCE_EVALUATION_LOG";
export const isEvaluationLogEnabled = (env: Env = process.env) => env[EVALUATION_LOG_SWITCH] === "true";
export async function recordEvaluation(r: Readiness, applied: ApplyOutcome, env: Env = process.env, now: Date = new Date()): Promise<"recorded" | "skipped" | "failed"> {
  if (!isEvaluationLogEnabled(env)) return "skipped";
  try {
    const outcome = r.ready ? "ready" : "not_ready";
    const key = crypto.createHash("sha256").update(`eval|${r.consumer}|${outcome}|${r.evidenceHash}|${now.toISOString().slice(0, 10)}`).digest("hex");
    const transitioned = applied.outcome === "activated" || applied.outcome === "deactivated";
    const current = transitioned ? await currentActivation(r.consumer) : null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).from("intelligence_activation_evaluations").insert({
      consumer: r.consumer, outcome, mechanism_enabled: isActivationMechanismEnabled(env), conditions: r.conditions, qualifying_counts: r.qualifying,
      evidence_period_start: r.evidencePeriod.start, evidence_period_end: r.evidencePeriod.end, implementation_version: r.version, evaluation_key: key, activation_log_id: current?.id ?? null,
    });
    if (error) {
      if ((error as { code?: string }).code === "23505") return "recorded";   // the same evaluation was already stored today
      console.error("[activation] evaluation record failed (ignored):", error.message); return "failed";
    }
    return "recorded";
  } catch (e) { console.error("[activation] evaluation record failed (ignored):", (e as Error).message); return "failed"; }
}

let inFlight: Promise<unknown> | null = null;   // single-flight per process only (the database compare-and-set is what protects across instances); holds no result, so nothing can go stale
/** Evaluate every consumer on its own and apply each outcome. Fail closed: unreadable facts make every consumer not ready (and an active one is deactivated). */
export async function evaluateAll(opts: { env?: Env; now?: Date; facts?: ReadinessFacts } = {}): Promise<{ results: (Readiness & { applied: ApplyOutcome })[] }> {
  const env = opts.env ?? process.env; let facts = opts.facts;
  if (!facts) { try { facts = await loadReadinessFacts(opts.now); } catch { facts = unreadableFacts((opts.now ?? new Date()).toISOString(), {}); } }
  const results: (Readiness & { applied: ApplyOutcome })[] = [];
  for (const consumer of RESOLVER_CONSUMERS) { const r = evaluateReadiness(consumer, facts); const applied = await applyReadiness(r, env); await recordEvaluation(r, applied, env, opts.now); results.push({ ...r, applied }); }
  return { results };
}

/** Event-driven trigger (call it when new dated evidence arrives, e.g. after missed-contribution detection, or when a customer joins): does nothing at all unless the mechanism is enabled; never throws; at most one evaluation at a time per process. */
export async function onEvidenceEvent(_reason: string, env: Env = process.env): Promise<void> {
  if (!isActivationMechanismEnabled(env) || inFlight) return;
  inFlight = evaluateAll({ env }).catch(() => undefined);
  try { await inFlight; } finally { inFlight = null; }
}
