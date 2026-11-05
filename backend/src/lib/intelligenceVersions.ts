// Stage 3 closure: ONE registry of the calculation versions of every Stage 3 intelligence output, so that anything that records an output later (the Stage 4 Decision Snapshot)
// can name exactly which calculation produced it. DESCRIPTIVE: it changes no calculation. Outputs that already carry their own version in their payload keep it there
// (post-payout-v1 in group_behavior_metrics.inputs_snapshot, fi-record-v1, completed-cycles-v1); the rest are named here and returned by the admin intelligence views.
// Bump a version when (and only when) the meaning of that output's calculation changes.
import { POST_PAYOUT_VERSION } from "./postPayoutPerformance";
import { COMPLETED_CYCLES_VERSION } from "./completedCycles";
import { IDENTITY_RECORD_VERSION } from "./financialIdentityRecord";

export const STAGE3_CALCULATION_VERSIONS = {
  postPayoutPerformance: POST_PAYOUT_VERSION,                 // "post-payout-v1"
  completedCycles: COMPLETED_CYCLES_VERSION,                  // "completed-cycles-v1"
  financialIdentityRecord: IDENTITY_RECORD_VERSION,           // "fi-record-v1" (four-part record)
  obligationDimension: "obligation-dimension-v1",             // groupObligationEvidence.ts: classes, rates, floor of 3 assessable obligations
  obligationClassification: "obligation-classes-v1",          // obligationClassification.ts: early / on_time / late_within_grace / ... derived from the Stage 1 log
  financialExposure: "exposure-v1",                           // held / owed / committed / available
  capitalDwell: "capital-dwell-v1",                           // observer: idle / committed / circulating / deployed / withdrawn / unclassified (FIFO allocation)
  collectiveObligationHealth: "collective-health-v1",         // groupHealthEvidence.ts (shadow; not a Health input)
  groupDescriptiveEvidence: "group-descriptive-v1",           // positions, early/reassigned payouts, leadership terms, default shares, composition
  rankingEvidence: "ranking-evidence-v1",                     // measured / insufficient / missing + unknown-aware shadow order
  legacyCounterComparison: "legacy-comparison-v1",            // counters versus evidence, per decision
  trustInputStates: "trust-input-states-v1",                  // measured / insufficient / unknown per Trust input
  failureAttribution: "failure-attribution-v1",               // maker-checker derivation (record / confirm / resolve)
  evidenceSufficiency: "evidence-sufficiency-v1",             // weakest-link confidence over quantity, recency, quality
} as const;
export type Stage3Calculation = keyof typeof STAGE3_CALCULATION_VERSIONS;
