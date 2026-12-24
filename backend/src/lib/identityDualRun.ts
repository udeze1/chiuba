import type { FinancialIdentityRecord, Assessment } from "./financialIdentityRecord";

// Stage 3B D8 (FD-04, M-J09): the Financial Identity DUAL-RUN. The new four-part record is the PRIMARY, explainable view; the legacy composite is carried beside it for comparison only.
// This is PURE: it compares what one record already holds (same user, same evidence, same observation period) and states where the legacy composite and the four parts disagree and WHY.
//   - the four-part record is always the authority ("authoritative": "four_part"); the legacy composite is never a substitute for missing evidence;
//   - information is classified, never blended: verified facts (a provider confirmed), observed behaviour (what happened), calculated assessments (the system's conclusions), unknown;
//   - versions, windows, confidence and evidence references are carried through as the record stated them.
// NOT a decision input: no eligibility, ranking, promotion, lending or member-facing exposure reads it (tests/intelligence/decision-consumers lists it as an observer module).
// PERSISTENCE: recording each run in a table needs a migration that has not been approved; until then the dual-run is computed on read and shown in the operator view only (nothing is stored).

export const IDENTITY_DUAL_RUN_VERSION = "fi-dual-run-v1";
export type DifferenceCode = "composite_without_assessed_evidence" | "composite_masks_unknown" | "composite_overlap_double_count" | "legacy_score_stands_in_for_missing_obligation_evidence" | "assessments_without_composite" | "assessed_with_low_confidence" | "no_comparison_possible";
export type Difference = { code: DifferenceCode; severity: "info" | "attention"; cause: string; detail: string; domains: string[] };
export type DualRunRecord = {
  version: string; recordVersion: string; userId: string; generatedAt: string;
  authoritative: "four_part"; legacyIsSubstitute: false;
  /** the observation windows each part used, as the record stated them (they are different on purpose; the composite states none) */
  observation: { assessments: { name: string; window: string; computedAt: string | null; modelVersion: string | null; confidence: string | null; evidenceRef: string | null; status: Assessment["status"]; /** present ONLY for an assessed part: what the part said (an unknown part carries no value) */ value?: number | string | null; band?: string | null }[]; legacyWindow: null };
  /** information kinds, kept apart */
  information: { verified: number; userProvidedUnverified: number; observed: number; calculatedAssessed: number; calculatedUnknown: number; unknownItems: number };
  fourPart: { assessed: string[]; unknown: string[] };
  legacy: { present: boolean; value: number | null; class: string | null; label: string | null };
  comparable: boolean;
  differences: Difference[];
};

const OVERLAP = ["Trust", "Group behaviour (legacy score)"];   // the legacy composite combines Trust, behaviour, capacity and the group score, and Trust already reads behaviour (the record's own label says it double counts)

export function compareIdentityDualRun(rec: FinancialIdentityRecord): DualRunRecord {
  const a = rec.calculatedAssessments;
  const assessed = a.filter(x => x.status === "assessed"), unknown = a.filter(x => x.status === "unknown");
  const lc = rec.legacyComposite;
  const legacyPresent = !!lc && lc.value != null;
  const differences: Difference[] = [];
  const names = (l: Assessment[]) => l.map(x => x.name);

  if (legacyPresent && assessed.length === 0)
    differences.push({ code: "composite_without_assessed_evidence", severity: "attention", cause: "the composite holds a value although none of the four-part assessments has enough evidence", detail: "The composite cannot be explained from the evidence the record holds; it is shown as a legacy value only.", domains: names(unknown) });
  else if (legacyPresent && unknown.length > 0)
    differences.push({ code: "composite_masks_unknown", severity: "attention", cause: "the composite is one number; an input with insufficient evidence is read as a value inside it, while the record keeps it unknown", detail: `Unknown in the record: ${names(unknown).join(", ")}. The composite does not say which inputs were measured.`, domains: names(unknown) });

  const overlapAssessed = OVERLAP.filter(n => assessed.some(x => x.name === n));
  if (legacyPresent && overlapAssessed.length === OVERLAP.length)
    differences.push({ code: "composite_overlap_double_count", severity: "info", cause: "the composite combines Trust and the legacy group score, and Trust already reads group behaviour", detail: "The same behaviour is counted in both inputs of the composite; the four-part record shows them separately.", domains: overlapAssessed });

  const gbAssessed = assessed.some(x => x.name === "Group behaviour (legacy score)"), obUnknown = unknown.some(x => x.name === "Group-obligation conduct");
  if (gbAssessed && obUnknown)
    differences.push({ code: "legacy_score_stands_in_for_missing_obligation_evidence", severity: "attention", cause: "the legacy group score has a value while the obligation evidence is insufficient", detail: "A score exists, but it rests on counters and peer standing, not on enough dated obligation evidence. It must not be read as the obligation record.", domains: ["Group behaviour (legacy score)", "Group-obligation conduct"] });

  if (!legacyPresent && assessed.length > 0)
    differences.push({ code: "assessments_without_composite", severity: "info", cause: "no legacy composite is stored for this person", detail: "The four-part record has assessments; there is nothing to compare them with. This is not an error.", domains: names(assessed) });

  const lowConf = assessed.filter(x => x.confidence === "low" || x.confidence === "insufficient");
  if (lowConf.length) differences.push({ code: "assessed_with_low_confidence", severity: "info", cause: "an assessment exists but its confidence is low", detail: `Low confidence: ${names(lowConf).join(", ")}. Confidence is shown beside the value and is not folded into the composite.`, domains: names(lowConf) });

  const comparable = legacyPresent && assessed.length > 0;
  if (!comparable) differences.push({ code: "no_comparison_possible", severity: "info", cause: legacyPresent ? "no assessed four-part domain" : "no legacy composite", detail: "Equivalence cannot be shown; none is claimed.", domains: [] });

  const obs = rec.observedHistory;
  return {
    version: IDENTITY_DUAL_RUN_VERSION, recordVersion: rec.recordVersion, userId: rec.userId, generatedAt: rec.generatedAt,
    authoritative: "four_part", legacyIsSubstitute: false,
    observation: { assessments: a.map(x => ({ name: x.name, window: x.window, computedAt: x.computedAt, modelVersion: x.modelVersion, confidence: x.confidence == null ? null : String(x.confidence), evidenceRef: x.evidenceRef, status: x.status, ...(x.status === "assessed" ? { value: x.value, band: x.band ?? null } : {}) })), legacyWindow: null },
    information: {
      verified: rec.verifiedFacts.length, userProvidedUnverified: rec.userProvided.length,
      observed: Object.values(obs.successfulTransactionsByType).reduce((s, n) => s + n, 0) + Object.values(obs.obligations).reduce((s, n) => s + (typeof n === "number" ? n : 0), 0),
      calculatedAssessed: assessed.length, calculatedUnknown: unknown.length, unknownItems: rec.unknown.length,
    },
    fourPart: { assessed: names(assessed), unknown: names(unknown) },
    legacy: { present: legacyPresent, value: lc?.value ?? null, class: lc?.class ?? null, label: lc?.label ?? null },
    comparable, differences,
  };
}
