import cron from "node-cron";
import { STR_RECONCILE_JOB, STR_RECONCILE_WATCHDOG_JOB, STR_RECONCILE_CRON, STR_RECONCILE_WATCHDOG_CRON, runStrReconciliationJob, verifyStrReconciliationCoverage } from "./strReconciliation";
import { runAuditOutcomeCheck } from "./auditOperations";
import { replayAuditFallback } from "./auditReliable";
import { runAsSystem } from "./requestContext";
import os from "os";
import { supabase } from "./supabase";
import { runDailyAnalytics, checkLedgerInvariants } from "./analytics";
import { runTreasurySnapshot } from "./treasury";
import { runSystemIntelligence } from "./systemIntelligence";
import { runFinancialIdentityPipeline } from "./financialIdentity";
import { runSignalEnrichmentPipeline, runSignalDecayPipeline } from "./signals";
import { runMetricsPipeline } from "./metrics";
import { runCapacityPipeline } from "./capacity";
import { runGroupBehaviorPipeline } from "./groupBehavior";
import { runMissedContributionDetection, runGroupReminders } from "./groupCycles";
import { runAutomaticGroupPayouts } from "./payoutEngine";
import { checkAndFlagFreeRiders, checkAndFlagEfReliantMembers } from "./rules";
import { runEmergencyFundDebtReminders } from "./emergencyFundDebt";
import { runTrustPipeline } from "./trust";
import { processNotificationQueue } from "./notificationQueue";
import { runStatementGeneration, runStatementCleanup } from "./statementGenerator";
import { runSanctionsRescreening, rescreeningJobResult } from "./sanctionsScreening";
import { runReconciliationGroup, verifyReconciliationCoverage, cleanupAbandonedReconciliationRuns } from "./reconciliation";
import { RECONCILIATION_GROUPS, SETTLEMENT_BATCH_CRON, COVERAGE_WATCHDOG_CRON } from "./reconciliationSchedule";
import { createOrUpdateSettlementBatch, finalizeSettlementBatch } from "./settlementBatch";
import { runProductAnalytics } from "./productAnalytics";
import { runExperimentAnalytics } from "./experiments";
import { runSLABreachDetection } from "./supportIntelligence";
import { runSupportDeliveryHealthCheck } from "./supportDeliveryHealth";
import { runMoneyNotificationHealthCheck } from "./notificationDeliveryHealth";
import { runSupportStaffAttentionCheck, SUPPORT_ORG_ID } from "./supportAttention";
import { processPushReceipts } from "./notificationQueue";
import { processPendingEvents } from "./eventProcessor";
import { ingestSystemEvent } from "./systemIntelligence";
import { alertOpsAdmins } from "./opsAlerts";
import { shouldAlertJobFailure } from "./jobAlerting";
import { reconcileUnresolvedGroupMoney } from "./groupMoneyReconciliation";
import { runPendingTransactionEscalation } from "./pendingEscalation";
import { runOperatingFundsCheck } from "./operatingFunds";
import { retryMirrorGaps } from "./mirrorControls";
import { runBookkeepingFailureWatch, runBookkeepingFailureEscalation, BOOKKEEPING_WATCH_JOB, BOOKKEEPING_ESCALATION_JOB } from "./bookkeepingWatch";
import { runDecisionSnapshotGapCheck, verifyGapCheckCoverage, SNAPSHOT_GAP_CHECK_JOB, SNAPSHOT_GAP_WATCHDOG_JOB } from "./decisionSnapshotMonitor";
import { runEvidenceDivergenceMonitor, verifyEvidenceMonitorCoverage, EVIDENCE_CHECK_JOB, EVIDENCE_WATCHDOG_JOB } from "./evidenceMonitor";
import { runSecuritySetupReminders } from "./securitySetup";
import { runOutwardPaymentResolution } from "./outwardPayments";
import { runDormantAccountReengagement } from "./reengagement";
import { runAnniversaryTracking } from "./anniversaryTracking";
import { runMonthlyMoneySummary } from "./moneySummary";
import { runUsagePrediction } from "./usagePrediction";
import { runKycIncompleteReminders } from "./kycReminder";
import { runScheduledPayments } from "./scheduledPayments";
import { runBirthdayTracking } from "./birthdayTracking";
import { recoverStrandedTransactions } from "./strandedTransactionRecovery";
import { recoverChargebackFollowUps } from "./chargebackFollowUps";
import { runCapitalRetentionPipeline, reconcileCapitalIntelligence } from "./capitalIntelligence";
import { detectRecurringObligations } from "./obligations";
import { runCrossAccountIntelligence } from "./crossAccountIntelligence";
import { expireStaleCheckpoints } from "./groupMigration";
import { processAiRelevantEvents } from "./ai/aiEventConsumer";
import { runFraudAmlSweep } from "./ai/fraudAmlIntelligence";
import { runSecurityCorrelationSweep } from "./ai/securityIntelligence";
import { processTreasuryEventOutbox } from "./treasury";
import { runFinancialIntegrityMonitor, checkMonitorFreshness, MONITOR_JOB, MONITOR_WATCHDOG_JOB, MONITOR_CRON, MONITOR_WATCHDOG_CRON, MONITOR_TIMEOUT_MS } from "./financialIntegrityMonitor";

// ── Layer 15 / Infrastructure — Automated Job Scheduler ───────────────────────
//
// Schedules three recurring background jobs and enforces one-at-a-time execution
// using a PostgreSQL partial unique index on scheduler_runs(job_name) WHERE status='running'.
//
// Safety properties:
//   - Distributed lock: INSERT fails with 23505 if another instance is already running the job.
//   - Idempotency: all analytics functions use upsert — re-running is always safe.
//   - Timeout protection: each job is raced against a max-duration promise.
//   - Startup cleanup: orphaned 'running' records from crashed instances are marked failed.
//   - Graceful shutdown: SIGTERM/SIGINT stops all cron tasks cleanly.

const INSTANCE_ID = `${os.hostname()}-${process.pid}`;

// `skipped`: the job deliberately did no work (a disabled feature). Recorded as status "skipped" (never "completed"), not a failure, never paged.
type JobResult = { success: boolean; skipped?: boolean; errors: string[] };

interface JobDef {
  name:        string;
  schedule:    string; // cron expression
  timezone:    string;
  description: string;
  timeoutMs:   number;
  run:         () => Promise<unknown>;
}

const JOBS: JobDef[] = [
  {
    name:        "daily_analytics",
    schedule:    "0 0 * * *",        // midnight WAT every day
    timezone:    "Africa/Lagos",
    description: "Full analytics pipeline: financial, user, community, trust metrics + intelligence",
    timeoutMs:   15 * 60 * 1000,    // 15 minutes max
    run:         () => runDailyAnalytics(),
  },
  {
    name:        "product_analytics",
    schedule:    "5 0 * * *",        // 00:05 WAT — just after daily_analytics
    timezone:    "Africa/Lagos",
    description: "Product Analytics: screen/feature daily rollup + funnel step completion",
    timeoutMs:   10 * 60 * 1000,
    run:         () => runProductAnalytics(),
  },
  {
    name:        "experiment_analytics",
    schedule:    "10 0 * * *",       // 00:10 WAT
    timezone:    "Africa/Lagos",
    description: "Experiment Analytics: daily per-variant conversion rollup for running experiments (no-op until a real experiment exists)",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runExperimentAnalytics(),
  },
  {
    name:        "ledger_invariants",
    schedule:    "0 */6 * * *",      // every 6 hours
    timezone:    "Africa/Lagos",
    description: "Financial integrity invariant checks: negative balances, float consistency, stale transactions, orphan ledger entries",
    timeoutMs:   5 * 60 * 1000,     // 5 minutes max
    run:         () => checkLedgerInvariants(),
  },
  {
    name:        "treasury_snapshot",
    schedule:    "0 * * * *",        // every hour on the hour
    timezone:    "Africa/Lagos",
    description: "Liquidity health snapshot: float position, reserves, forecasts",
    timeoutMs:   3 * 60 * 1000,     // 3 minutes max
    run:         () => runTreasurySnapshot(),
  },
  {
    name:        "system_intelligence",
    schedule:    "*/30 * * * *",     // every 30 minutes
    timezone:    "Africa/Lagos",
    description: "System intelligence scan: compute health metrics, detect risk clusters across all layers",
    timeoutMs:   5 * 60 * 1000,     // 5 minutes max
    run:         () => runSystemIntelligence(),
  },
  {
    name:        "metrics_recompute",
    schedule:    "30 1 * * *",       // 1:30am WAT daily — after enrichment (1am), before FI pipeline (2am)
    timezone:    "Africa/Lagos",
    description: "Behavioral Metrics batch recompute: refresh all windows (7d/30d/90d/lifetime) for all users — updates decay factors and window boundaries",
    timeoutMs:   15 * 60 * 1000,
    run:         () => runMetricsPipeline(),
  },
  {
    name:        "capacity_recompute",
    schedule:    "45 1 * * *",       // 1:45am WAT daily — after metrics (1:30am), before FI pipeline (2am)
    timezone:    "Africa/Lagos",
    description: "Financial Capacity batch recompute: refresh all windows (7d/30d/90d/lifetime) for all users + recalculate capacity_percentile rankings",
    timeoutMs:   15 * 60 * 1000,
    run:         () => runCapacityPipeline(),
  },
  {
    name:        "group_behavior_recompute",
    schedule:    "50 1 * * *",       // 1:50am WAT — after capacity (1:45am), before trust (1:55am)
    timezone:    "Africa/Lagos",
    description: "Group Behavior Intelligence batch recompute: circles, commitment, consistency, social capital, circle_multiplier for all users",
    timeoutMs:   10 * 60 * 1000,
    run:         () => runGroupBehaviorPipeline(),
  },
  {
    name:        "trust_recompute",
    schedule:    "55 1 * * *",       // 1:55am WAT daily — after capacity (1:45am), before FI pipeline (2am)
    timezone:    "Africa/Lagos",
    description: "Trust Engine batch recompute: refresh trust scores, bands, maturity, and operational limits for all users",
    timeoutMs:   10 * 60 * 1000,
    run:         () => runTrustPipeline(),
  },
  {
    name:        "group_free_rider_check",
    schedule:    "58 1 * * *",       // 1:58am WAT — after both signal_enrichment (1am) and group_behavior_recompute (1:50am) have fresh data
    timezone:    "Africa/Lagos",
    description: "Group Savings: connects free_rider_score/payout_seeking_flag (both already computed nightly) to a real, conservative action — flag + notify group leader, never an automatic payout block",
    timeoutMs:   5 * 60 * 1000,
    run:         async () => {
      const result = await checkAndFlagFreeRiders();
      return { success: result.errors.length === 0, errors: result.errors };
    },
  },
  {
    name:        "emergency_fund_reliance_check",
    schedule:    "59 1 * * *",       // 1:59am WAT — right after group_free_rider_check, same conservative flag+notify shape
    timezone:    "Africa/Lagos",
    description: "Emergency Fund Debt Attribution & Recovery: flags a member with 3+ lifetime Emergency Fund debt events and notifies the group leader — never an automatic block",
    timeoutMs:   5 * 60 * 1000,
    run:         async () => {
      const result = await checkAndFlagEfReliantMembers();
      return { success: result.errors.length === 0, errors: result.errors };
    },
  },
  {
    name:        "emergency_fund_debt_reminders",
    schedule:    "0 8 * * 0",        // Sunday 8am WAT — weekly, not daily, to avoid nagging a debtor every day
    timezone:    "Africa/Lagos",
    description: "GS-46: outstanding Emergency Fund balance reminder, 7-day per-debt cooldown",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runEmergencyFundDebtReminders(),
  },
  {
    name:        "signal_enrichment",
    schedule:    "0 1 * * *",        // 1am WAT daily — after analytics (midnight), before FI pipeline (2am)
    timezone:    "Africa/Lagos",
    description: "Signal enrichment: compute free_rider_score, churn_risk_score, debt_interference_detected for all active users",
    timeoutMs:   10 * 60 * 1000,    // 10 minutes
    run:         () => runSignalEnrichmentPipeline(),
  },
  {
    name:        "signal_decay",
    schedule:    "0 0 * * 0",        // Sunday midnight WAT — weekly temporal decay pass
    timezone:    "Africa/Lagos",
    description: "Signal decay: update signal_weight on aging behavioral_signals rows (31d→0.7, 91d→0.5, 181d→0.2)",
    timeoutMs:   5 * 60 * 1000,     // 5 minutes
    run:         () => runSignalDecayPipeline(),
  },
  {
    name:        "financial_identity_pipeline",
    schedule:    "0 2 * * *",        // 2am WAT daily — after analytics + enrichment so all upstream data is fresh
    timezone:    "Africa/Lagos",
    description: "Financial Identity computation: synthesize all 5 upstream layers into user Financial Identity profiles",
    timeoutMs:   20 * 60 * 1000,    // 20 minutes — batch operation across all users
    run:         () => runFinancialIdentityPipeline(),
  },
  {
    name:        "capital_intelligence_reconciliation",
    schedule:    "5 2 * * *",        // 2:05am WAT — open slot; backstop for any dropped fire-and-forget
                                      // triggerCapitalIntelligence call (capacity.ts's nightly batch does
                                      // NOT cascade into this layer, so this is the only safety net)
    timezone:    "Africa/Lagos",
    description: "Capital Intelligence Task 12: catches any account whose real-time FIFO ingestion was dropped (crash/timeout), calling the same atomic RPC live traffic uses",
    timeoutMs:   10 * 60 * 1000,
    run:         async () => {
      const result = await reconcileCapitalIntelligence();
      return { success: result.errors.length === 0, errors: result.errors };
    },
  },
  {
    name:        "capital_retention_rollup",
    schedule:    "10 2 * * *",       // 2:10am WAT — after the reconciliation backstop (2:05am) so today's freshest lots/deployments are captured before aggregating
    timezone:    "Africa/Lagos",
    description: "Capital Intelligence Task 11: aggregates capital_lots/capital_deployments into per-user dwell-time, retention, and deployment-velocity metrics for all 4 windows",
    timeoutMs:   15 * 60 * 1000,
    run:         () => runCapitalRetentionPipeline(),
  },
  {
    name:        "recurring_obligation_detection",
    schedule:    "15 2 * * *",       // 2:15am WAT — open slot, no dependency on capacity/trust
    timezone:    "Africa/Lagos",
    description: "Obligation & Intent Intelligence Task 20: detects genuinely-observable recurring bill/airtime/data patterns (success-status only) from transactions.metadata, never fabricating an obligation type the data can't support",
    timeoutMs:   10 * 60 * 1000,
    run:         async () => {
      const result = await detectRecurringObligations();
      return { success: result.errors.length === 0, errors: result.errors };
    },
  },
  {
    name:        "cross_account_intelligence",
    schedule:    "20 2 * * *",       // 2:20am WAT — open slot, no dependency on the other 2:05/2:10/2:15 jobs
    timezone:    "Africa/Lagos",
    description: "Cross-Account/Collusion Intelligence (Final Production Closure item 4): detects shared-device clusters, reciprocal transfer pairs, and fan concentration — writes evidence signals only, never blocks, never auto-escalates",
    timeoutMs:   10 * 60 * 1000,
    run:         async () => {
      const result = await runCrossAccountIntelligence();
      return { success: result.errors.length === 0, errors: result.errors };
    },
  },
  {
    name:        "event_processing",
    schedule:    "* * * * *",        // every minute — must run ahead of notification_dispatch below so a
                                      // freshly-generated notification has a queued delivery row to pick up
                                      // in the same or next tick, not a full extra minute later
    timezone:    "Africa/Lagos",
    description: "Advances pending events to processed and fans out to notifications via notificationEventMapping.ts. Found live during the Layer 17 support-workflow verification: processPendingEvents() (eventProcessor.ts) existed, fully built and idempotent, but was only ever reachable via the manual POST /events/process admin endpoint — nothing scheduled it, so no event of any type had ever automatically become a notification. 189 events were sitting pending (some processed count existed only from ad-hoc manual/dev calls) before this job was added.",
    timeoutMs:   45 * 1000,
    run:         async () => {
      const result = await processPendingEvents(200);
      return { success: result.failed === 0, errors: result.failed > 0 ? [`${result.failed} event(s) failed to process`] : [] };
    },
  },
  {
    name:        "ai_event_consumer",
    schedule:    "*/2 * * * *",      // every 2 minutes — a second, independent subscriber to `events`
                                      // (see aiEventConsumer.ts's own header), deliberately not on the
                                      // same 1-minute cadence as event_processing above so the two are
                                      // never mistaken for coordinated/coupled jobs
    timezone:    "Africa/Lagos",
    description: "AI Operational Layer V1, Phase 2/D2 — dispatches real reconciliation/treasury/trust/security trigger events to the read-only AI investigation modules, from a durable ai_consumer_checkpoints position (not a fixed lookback window) so downtime/restarts are always caught up on. Writes only to ai_findings/ai_investigation_runs/ai_consumer_checkpoints.",
    timeoutMs:   60 * 1000,
    run:         async () => {
      const result = await processAiRelevantEvents();
      return { success: result.errors.length === 0, errors: result.errors };
    },
  },
  {
    name:        "ai_fraud_aml_sweep",
    schedule:    "30 3 * * *",       // 3:30am WAT — open slot, after cross_account_intelligence (2:20am) and
                                      // sanctions_rescreening, ahead of daily_analytics's own 3-job block
    timezone:    "Africa/Lagos",
    description: "AI Operational Layer V1, Phase 2 — daily sweep over open str_reports drafts, severity>=3 fraud_flags, and stale aml_cases (architecture doc Section 3.2.D). Never resolves a case or flag, never drafts/submits an STR.",
    timeoutMs:   10 * 60 * 1000,
    run:         async () => {
      const result = await runFraudAmlSweep();
      return { success: result.errors.length === 0, errors: result.errors };
    },
  },
  {
    name:        "ai_security_correlation_sweep",
    schedule:    "15 * * * *",       // hourly, quarter past — the domain's primary analytical value per
                                      // architecture doc Section 3.4.D (event-triggered alone under-uses
                                      // what's already captured)
    timezone:    "Africa/Lagos",
    description: "AI Operational Layer V1, Phase 2 — hourly correlation sweep across admin_actions (highest-risk action types) and new cross_account_signals rows. Never freezes, restricts, or revokes anything.",
    timeoutMs:   10 * 60 * 1000,
    run:         async () => {
      const result = await runSecurityCorrelationSweep();
      return { success: result.errors.length === 0, errors: result.errors };
    },
  },
  {
    name:        "notification_dispatch",
    schedule:    "* * * * *",        // every minute — Section 3's cron lane; see notificationQueue.ts for why this
                                      // substitutes for a persistent Realtime lane in this pass (near-instant
                                      // dispatch without the added operational risk of a websocket consumer)
    timezone:    "Africa/Lagos",
    description: "Notification dispatch: send queued notification_deliveries rows, retry per tier ladder, dead-letter on exhaustion (Section 3, 8, 9)",
    timeoutMs:   45 * 1000,          // 45 seconds — must stay well under the 1-minute cadence
    run:         async () => {
      // Batch size empirically measured (CHiUBA Technical Debt Finding 2,
      // 2026-08-16): dispatchOne() costs ~1.4-1.8s/item under real
      // conditions (several sequential DB round trips per delivery), not
      // the near-instant cost this 200-item batch originally assumed — a
      // 200-item batch could never complete within timeoutMs, so it timed
      // out on effectively every real run, was recorded "failed" by the
      // scheduler while the abandoned batch kept executing in the
      // background, and never made reliable forward progress. 20 items at
      // that measured cost completes in ~28-36s, comfortably inside the
      // 45s budget. This changes only throughput/timing, not what
      // dispatchOne() does or what counts as success — see
      // docs/KNOWN_TECHNICAL_DEBT.md for the full investigation.
      const result = await processNotificationQueue(20);
      return {
        success: result.failed === 0 && result.deadLettered === 0,
        errors: result.deadLettered > 0 ? [`${result.deadLettered} notification(s) dead-lettered — see notification_dead_letter`] : [],
      };
    },
  },
  {
    name:        "statement_generation",
    schedule:    "* * * * *",        // every minute — one pending request claimed per tick (see statementGenerator.ts)
    timezone:    "Africa/Lagos",
    description: "Download Statement: claim one pending statement_requests row, render + encrypt + upload, mark completed/failed",
    timeoutMs:   60 * 1000,          // rendering a large PDF is the slow part; stay under the 1-minute cadence
    run:         () => runStatementGeneration(),
  },
  {
    name:        "statement_cleanup",
    schedule:    "0 3 * * *",        // 3am WAT daily
    timezone:    "Africa/Lagos",
    description: "Delete expired statement files from storage and null the pointer (request row itself is never deleted — it's the audit trail)",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runStatementCleanup(),
  },
  {
    name:        "sanctions_rescreening",
    schedule:    "0 4 * * *",        // 4am WAT daily — bounded batch (RESCREEN_BATCH_SIZE) per run
    timezone:    "Africa/Lagos",
    description: "Compliance: re-screen verified users whose sanctions check is stale/missing — watchlists change after onboarding, a user cleared once isn't necessarily still clear",
    timeoutMs:   5 * 60 * 1000,
    run:         async () => {
      return rescreeningJobResult(await runSanctionsRescreening());
    },
  },
  // Reconciliation, split into bounded groups (lib/reconciliationSchedule.ts). Each group has its own time budget, the run
  // stops itself at the budget and records a failure, and the coverage watchdog below proves every required check completed.
  ...RECONCILIATION_GROUPS.map((group): JobDef => ({
    name:        group.name,
    schedule:    group.cron,
    timezone:    "Africa/Lagos",
    description: `Reconciliation group (${group.types.join(", ")}): each check isolated; a check that fails, times out or cannot read its data FAILS the job with the reason`,
    timeoutMs:   group.timeoutMs,
    run:         async () => {
      const result = await runReconciliationGroup(group.types, { budgetMs: group.budgetMs });
      return { success: result.success, errors: result.errors };
    },
  })),
  {
    name:        "reconciliation_coverage_watchdog",
    schedule:    COVERAGE_WATCHDOG_CRON,
    timezone:    "Africa/Lagos",
    description: "Proves the reconciliation actually covered everything: every required check must have COMPLETED within the last 30 hours; any that was skipped, timed out, failed or never scheduled fails this job and pages the admins",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => {
      const report = await verifyReconciliationCoverage();
      return {
        success: report.ok,
        errors: report.ok ? [] : [`Reconciliation did NOT cover: ${report.missing.join(", ")} (no completed run in the last ${report.windowHours}h)`],
      };
    },
  },
  // W46: missed-STR-draft reconciliation and its missed-run watchdog. INERT unless STR_RECONCILIATION_ENABLED === "true" (reported as "skipped"); cadence is a placeholder pending founder decision D-W44-1.
  {
    name:        STR_RECONCILE_JOB,
    schedule:    STR_RECONCILE_CRON,
    timezone:    "Africa/Lagos",
    description: "Finds undecided critical auto-escalated AML cases with no STR draft and re-drafts them (drafts only; nothing is filed or sent); a case a person has decided is never re-drafted; fails when it cannot read its data or a gap remains. Skipped while STR_RECONCILIATION_ENABLED is not true",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runStrReconciliationJob(),
  },
  {
    name:        STR_RECONCILE_WATCHDOG_JOB,
    schedule:    STR_RECONCILE_WATCHDOG_CRON,
    timezone:    "Africa/Lagos",
    description: "Proves the STR reconciliation actually ran to the end within the window; a missed or never-completed run fails this job and pages the admins. Skipped while STR_RECONCILIATION_ENABLED is not true",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => {
      const r = await verifyStrReconciliationCoverage();
      if (r.skipped) return { success: true, skipped: true, errors: [r.reason ?? "SKIPPED_FEATURE_DISABLED"] };
      return { success: r.ok, errors: r.ok ? [] : [r.reason ?? "STR reconciliation not verified"] };
    },
  },
  {
    name:        "treasury_event_recovery",
    schedule:    "*/5 * * * *",
    timezone:    "Africa/Lagos",
    description: "OW-90: re-drives every open treasury-event intent (event + counter in one transaction, then the mirror entry; idempotent), and fails when an intent has failed permanently or a recent ledger-success transaction has no treasury event and no intent. Skips (does nothing) until the outbox migration exists.",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => {
      const r = await processTreasuryEventOutbox();
      if (!r.available) return { success: true, skipped: true, errors: [] };
      return { success: r.errors.length === 0, errors: r.errors };
    },
  },
  {
    name:        MONITOR_JOB,
    schedule:    MONITOR_CRON,
    timezone:    "Africa/Lagos",
    description: "LR-016: runs the READ-ONLY financial-integrity monitor (financial_integrity_report), requires every declared check to have executed, records one reconciliation_runs record (what check F21 looks for), and alerts the active admins when the set of CRITICAL findings changes. Never repairs or edits anything.",
    timeoutMs:   MONITOR_TIMEOUT_MS,
    run:         async () => runFinancialIntegrityMonitor(),
  },
  {
    name:        MONITOR_WATCHDOG_JOB,
    schedule:    MONITOR_WATCHDOG_CRON,
    timezone:    "Africa/Lagos",
    description: "LR-016: proves the monitor is current. Fails (and pages through the essential-job path) when no completed monitor run exists within 30 hours, when the latest scheduled run failed or timed out, or when a run started and never completed.",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => checkMonitorFreshness(),
  },
  {
    name:        "group_money_outcome_reconciliation",
    schedule:    "*/10 * * * *",     // every 10 minutes
    timezone:    "Africa/Lagos",
    description: "Group money: settles contributions / Emergency Fund covers / Emergency Fund repayments / payouts (judged by ledger amounts; a held payout whose ledger shows nothing moved only has its hold lifted, never failed) whose outcome was UNKNOWN, from the immutable ledger only (success -> recorded once; no ledger entry after the 10-minute lease -> failed and the claim released; partial or unreadable -> left and escalated). Never moves money",
    timeoutMs:   4 * 60 * 1000,
    run:         () => reconcileUnresolvedGroupMoney(),
  },
  {
    name:        "pending_transaction_escalation",
    schedule:    "*/15 * * * *",
    timezone:    "Africa/Lagos",
    description: "D-MF-07: MONITORING ONLY. Pages the ops admins while any transaction has stayed pending past its provisional per-type threshold (transfers/withdrawals 24h, bills 4h, payouts 30 min, deposits 2h; override with PENDING_ALERT_THRESHOLDS_JSON). Never fails, refunds, reverses, retries or releases anything",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => { const r = await runPendingTransactionEscalation(); return { success: r.success, errors: r.errors }; },
  },
  {
    name:        "mfb_mirror_retry",
    schedule:    "*/30 * * * *",
    timezone:    "Africa/Lagos",
    description: "D-MF-04: finds float cash movements whose bank-mirror posting is missing and retries them with the same idempotent, movement-keyed posting (never doubled). A debit the mirror cannot cover is NOT forced; it stays a visible gap until a verified opening balance exists. Fails (and pages) only on an unexpected posting error. Never touches customer money",
    timeoutMs:   4 * 60 * 1000,
    run:         async () => { const r = await retryMirrorGaps(); return { success: r.success, errors: r.errors }; },
  },
  {
    name:        "operating_funds_check",
    schedule:    "*/30 * * * *",
    timezone:    "Africa/Lagos",
    description: "D-MF-05: pages the ops admins when CHiUBA's own operating funds (chiuba_operating) are negative or below OPERATING_FUNDS_FLOOR_NAIRA. Read-only; no float amount is assumed",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => { const r = await runOperatingFundsCheck(); return { success: r.success, errors: r.errors }; },
  },
  {
    name:        BOOKKEEPING_WATCH_JOB,
    schedule:    "*/15 * * * *",
    timezone:    "Africa/Lagos",
    description: "Pages the ops admins (existing scheduled_job_failure_alert path) while an OPEN bookkeeping_write_failed system event needs a person: any needs_reconciliation failure, or a retry_next_run failure that has not healed in 2 hours. Acknowledge via PATCH /system/events/:id/status",
    timeoutMs:   2 * 60 * 1000,
    run:         () => runBookkeepingFailureWatch(),
  },
  {
    name:        BOOKKEEPING_ESCALATION_JOB,
    schedule:    "5 * * * *",
    timezone:    "Africa/Lagos",
    description: "Escalation: fails (and pages again, on its own throttle) while any open bookkeeping failure is older than 24 hours, i.e. unacknowledged",
    timeoutMs:   2 * 60 * 1000,
    run:         () => runBookkeepingFailureEscalation(),
  },
  {
    name:        EVIDENCE_CHECK_JOB,
    schedule:    "20 * * * *",       // hourly at :20 (off the :00 and :05 analytics/treasury starts)
    timezone:    "Africa/Lagos",
    description: "Stage 1 evidence: runs run_evidence_divergence_check() and reports unexplained divergence and known capture failures apart; a check that fails is reported as NOT VERIFIED, never as clean. Read-only apart from appending findings",
    timeoutMs:   4 * 60 * 1000,
    run:         () => runEvidenceDivergenceMonitor(),
  },
  {
    name:        EVIDENCE_WATCHDOG_JOB,
    schedule:    "50 */3 * * *",     // every 3 hours at :50: proves the hourly check actually executed
    timezone:    "Africa/Lagos",
    description: "Stage 1 evidence: fails (and pages the admins) if the divergence check has not demonstrably executed in the last 3 hours",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => {
      const report = await verifyEvidenceMonitorCoverage();
      return { success: report.ok, errors: report.ok ? [] : [report.reason ?? "the evidence divergence check is not running"] };
    },
  },
  {
    name:        SNAPSHOT_GAP_CHECK_JOB,
    schedule:    "35 */3 * * *",     // every 3 hours at :35 (Stage 2: Trust band changes without a decision snapshot; inert while ENABLE_DECISION_SNAPSHOTS is off)
    timezone:    "Africa/Lagos",
    description: "Stage 2 decision snapshots: reports recorded Trust-capture failures and Trust bands that changed without a snapshot (read-only); a check that cannot run is reported as NOT VERIFIED, never as clean",
    timeoutMs:   4 * 60 * 1000,
    run:         () => runDecisionSnapshotGapCheck(),   // switch off: reports status "skipped" (feature disabled), never completed/clean
  },
  {
    name:        SNAPSHOT_GAP_WATCHDOG_JOB,
    schedule:    "50 */6 * * *",     // every 6 hours at :50: proves the gap check actually executed (inert while the switch is off)
    timezone:    "Africa/Lagos",
    description: "Stage 2 decision snapshots: fails (and pages the admins) if the gap check has not demonstrably executed in the last 6 hours",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => {
      const report = await verifyGapCheckCoverage();
      if (report.state === "disabled") return { success: true, skipped: true, errors: [report.reason ?? "SKIPPED_FEATURE_DISABLED"] };   // disabled: skipped, not failed, not clean
      return { success: report.ok, errors: report.ok ? [] : [report.reason ?? "the decision-snapshot gap check is not running"] };
    },
  },
  {
    name:        "group_missed_contribution_detection",
    schedule:    "0 5 * * *",        // 5am WAT daily — grace periods are day-granular, no need for finer cadence
    timezone:    "Africa/Lagos",
    description: "Group Savings: marks contributions still pending past their grace period as missed, resets/increments streak counters, and triggers automatic removal after 2 consecutive misses (docs/GROUP_MANAGEMENT_MODEL.md §2)",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runMissedContributionDetection(),
  },
  {
    name:        "group_automatic_payouts",
    schedule:    "15 5 * * *",       // 5:15am WAT daily — after group_missed_contribution_detection (5am) so the current cycle's contribution statuses are settled first
    timezone:    "Africa/Lagos",
    description: "Group Savings Item 10: for automatic-order groups past their current cycle's grace period, executes the scheduled recipient's payout with zero leader involvement (Emergency Fund covers any shortfall exactly as the leader-triggered path always did; retried automatically on the next run if still short)",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runAutomaticGroupPayouts(),
  },
  {
    name:        "group_reminders",
    schedule:    "0 8 * * *",        // 8am WAT daily — a sensible local-time hour for a reminder, unlike the small-hours pipeline jobs
    timezone:    "Africa/Lagos",
    description: "Group Savings: contribution due-soon / overdue / grace-period reminders (GS-35/36/37) and payout-turn-approaching (GS-27) — pure date-window queries against the schedule, no new detection logic",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runGroupReminders(),
  },
  {
    name:        "security_setup_reminders",
    schedule:    "0 9 * * *",        // 9am WAT daily — same reminder-hour convention as group_reminders
    timezone:    "Africa/Lagos",
    description: "Notification Roadmap Phase 1.4: SR-10 — reminds users who completed onboarding but never set a PIN (their real Supabase Auth credential), gated by a 7-day grace period and a 30-day per-user cooldown",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runSecuritySetupReminders(),
  },
  {
    name:        "dormant_account_reengagement",
    schedule:    "0 9 * * *",        // 9am WAT daily — same reminder-hour convention
    timezone:    "Africa/Lagos",
    description: "Notification Roadmap Phase 1.7: RL-03 — nudges users with no login in 30 days (or, for a user who never returned, 30 days since account creation), gated by a 30-day per-user cooldown",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runDormantAccountReengagement(),
  },
  {
    name:        "anniversary_tracking",
    schedule:    "0 9 * * *",        // 9am WAT daily — same reminder-hour convention
    timezone:    "Africa/Lagos",
    description: "Notification Roadmap Phase 1.8: GS-33 (group anniversary, yearly) and RL-04 (membership milestone, 1/3/6 months then yearly) — pure date-comparison against groups.created_at / users.created_at, no new tables",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runAnniversaryTracking(),
  },
  {
    name:        "monthly_money_summary",
    schedule:    "0 9 1 * *",        // 9am WAT on the 1st of each month — reports the calendar month that just ended
    timezone:    "Africa/Lagos",
    description: "Notification Roadmap Phase 2.1: MM-18 — per-user weekly/monthly money summary (total in/out/net) computed from ledger_entries, skipped for users with no activity that month, deduped per (user, month, year)",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runMonthlyMoneySummary(),
  },
  {
    name:        "usage_prediction",
    schedule:    "0 10 * * *",       // 10am WAT daily — after the 9am reminder batch
    timezone:    "Africa/Lagos",
    description: "Notification Roadmap Phase 2.2: MM-17 — predicts an airtime/data top-up is coming due from the user's own purchase-interval history, gated by a 14-day per-user cooldown",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runUsagePrediction(),
  },
  {
    name:        "scheduled_payments",
    schedule:    "*/15 * * * *",     // every 15 minutes — payments should execute reasonably promptly once due, same cadence as support_sla_breach_detection
    timezone:    "Africa/Lagos",
    description: "Notification Roadmap Feature 6/9: MM-25/MM-26 — executes due scheduled airtime top-ups through the same primitives POST /utilities/airtime uses",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runScheduledPayments(),
  },
  {
    name:        "audit_outcome_check",
    schedule:    "*/5 * * * *",      // every 5 minutes: finds payment attempts with no outcome (past the grace period) and unresolved unknown provider outcomes; one finding and one alert per unresolved attempt
    timezone:    "Africa/Lagos",
    description: "Audit foundation: detect_audit_discrepancies() — attempts without an outcome record and unknown outcomes still unsettled; records findings for operators (/admin/audit-ops), never treats a missing outcome as a failure",
    timeoutMs:   2 * 60 * 1000,
    run:         () => runAuditOutcomeCheck(),
  },
  {
    name:        "audit_fallback_replay",
    schedule:    "*/5 * * * *",      // every 5 minutes: only rows that are still unreplayed (a Tier B/C audit write that could not reach admin_actions); normally zero rows
    timezone:    "Africa/Lagos",
    description: "KYC Stage 3 Batch 3 (Decision 5): replays durable audit-fallback rows into admin_actions (idempotent by key; a row is marked replayed once and never deleted) and raises an alert for any row older than one hour",
    timeoutMs:   2 * 60 * 1000,
    run:         () => replayAuditFallback({ maxAgeMs: 60 * 60 * 1000 }),
  },
  {
    name:        "stranded_transaction_recovery",
    schedule:    "*/30 * * * *",     // every 30 minutes — a rare, narrow edge case (debit succeeded, provider failed, the automatic reversal ALSO failed); no urgency benefit to a tighter cadence, and running later gives a transient DB error room to have resolved
    timezone:    "Africa/Lagos",
    description: "Financial Integrity Audit (2026-08-05), §6: deterministic, idempotent recovery for withdrawal/airtime/data/bill transactions stuck at status='failed' with metadata.requiresManualReview after a compensating credit itself failed — a state the generic admin reversal tool structurally can't reach (status != 'success')",
    timeoutMs:   5 * 60 * 1000,
    run:         () => recoverStrandedTransactions(),
  },
  {
    name:        "chargeback_followup_recovery",
    schedule:    "*/10 * * * *",     // every 10 minutes: only cases resolved 2 minutes to 7 days ago whose follow-up (ticket message, ticket resolution, events, audit row) was interrupted
    timezone:    "Africa/Lagos",
    description: "OW-84 (Day 62): finishes the post-commit follow-ups of resolved chargeback cases (chargeback_resolved and support_ticket_resolved events, ticket message and resolution, administrator audit row) that a failed or interrupted request left undone. Never moves money, never changes a case; idempotent (deterministic event identity, claim on the ticket row).",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => { const r = await recoverChargebackFollowUps(); return { success: r.errors.length === 0, errors: r.errors }; },
  },
  {
    name:        "outward_payment_resolution",
    schedule:    "*/2 * * * *",      // every 2 minutes: an unknown provider outcome (D2) should not leave a customer waiting
    timezone:    "Africa/Lagos",
    description: "Settles outward payments (withdrawal/airtime/data/bill) whose provider outcome was unknown: asks the provider for the definite status, then finishes (success) or reverses (failed) exactly once. Never refunds or resends on an unverified answer; escalates to operations after 30 minutes",
    timeoutMs:   2 * 60 * 1000,
    run:         () => runOutwardPaymentResolution(),
  },
  {
    name:        "birthday_tracking",
    schedule:    "0 9 * * *",        // 9am WAT daily — same reminder-hour convention as anniversary_tracking
    timezone:    "Africa/Lagos",
    description: "RL-12: celebrates a user's birthday — pure month/day comparison against profiles.date_of_birth (optional, already fully wired since the Profile & Settings Production Pass), deduped per calendar year",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runBirthdayTracking(),
  },
  {
    name:        "kyc_incomplete_reminders",
    schedule:    "0 9 * * *",        // 9am WAT daily — same reminder-hour convention
    timezone:    "Africa/Lagos",
    description: "Notification Roadmap Phase 2.4: RL-02 — reminds users who onboarded but never submitted KYC at all (kyc_status still 'pending', kyc_tier still 0), gated by a 3-day grace period and a 30-day per-user cooldown",
    timeoutMs:   5 * 60 * 1000,
    run:         () => runKycIncompleteReminders(),
  },
  {
    name:        "settlement_batch_processing",
    schedule:    SETTLEMENT_BATCH_CRON, // 4:05am WAT daily — after the last reconciliation group (03:55 + its 7 min timeout) so batch finalization has fresh settlement_states
    timezone:    "Africa/Lagos",
    description: "Groups yesterday's externally-settled transactions (deposits/withdrawals) into a settlement_batches row, then finalizes it against reconciliation's per-transaction verdict",
    timeoutMs:   5 * 60 * 1000,
    run:         async () => {
      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const { newlyBatched } = await createOrUpdateSettlementBatch(yesterday);
      const { status, unreconciled } = await finalizeSettlementBatch(yesterday);
      return {
        success: status !== "failed",
        errors: status === "failed" ? [`Batch ${yesterday}: ${unreconciled} unreconciled transaction(s) — see reconciliation_mismatches`] : [],
      };
    },
  },
  {
    name:        "support_sla_breach_detection",
    schedule:    "*/15 * * * *",     // every 15 minutes — SLA breaches need timely detection, unlike the once-daily batch jobs
    timezone:    "Africa/Lagos",
    description: "Layer 17: scans open/in_progress tickets for a newly-breached SLA and emits support_ticket_sla_breached (SC-08, Internal — ops/support-lead visibility only). Previously only computed on-demand via GET /support/admin/sla, never proactively detected.",
    timeoutMs:   2 * 60 * 1000,
    run:         () => runSLABreachDetection(),
  },
  {
    name:        "support_delivery_health",
    schedule:    "*/15 * * * *",
    timezone:    "Africa/Lagos",
    description: "Support P0: raises an open system_events_aggregated alert (deduplicated per entity) for support notifications (SC-01/02/04/05/09) with no successful delivery after 30 min, still 'queued' after 60 min, or whose support event was never processed after 15 min. Observer-only — reads notifications/notification_deliveries/events, writes only the alert row.",
    timeoutMs:   2 * 60 * 1000,
    run:         () => runSupportDeliveryHealthCheck(),
  },
  {
    name:        "notification_push_receipts",
    schedule:    "*/5 * * * *",
    timezone:    "Africa/Lagos",
    description: "Notifications R-2: polls Expo for the receipts of push tickets accepted 15+ minutes ago, deactivates tokens Expo reports as DeviceNotRegistered, marks deliveries provider-confirmed, and escalates a push that every device rejected. Provider-level truth only — a receipt is not proof a phone displayed the notification.",
    timeoutMs:   2 * 60 * 1000,
    run:         async () => { await processPushReceipts(); return { success: true, errors: [] }; },
  },
  {
    name:        "money_notification_health",
    schedule:    "*/15 * * * *",
    timezone:    "Africa/Lagos",
    description: "Notifications R-3: raises an open system_events_aggregated alert (one per notification) for High/Critical money notifications with no successful delivery after 30 min, and one high-severity spike alert when 5+ occur within an hour. Observer-only.",
    timeoutMs:   2 * 60 * 1000,
    run:         () => runMoneyNotificationHealthCheck(),
  },
  {
    name:        "support_staff_attention",
    schedule:    "*/10 * * * *",
    timezone:    "Africa/Lagos",
    description: "Support R-5: raises an open ops alert for a ticket awaiting a staff reply (new, or customer replied) for 30+ min, and a queue-backlog alert at 10+ waiting. Observer-only; reads support_tickets/ticket_messages, writes only the alert row.",
    timeoutMs:   2 * 60 * 1000,
    run:         () => runSupportStaffAttentionCheck(SUPPORT_ORG_ID),
  },
  {
    name:        "migration_checkpoint_expiry",
    schedule:    "0 9 * * *",        // 9am WAT daily — same reminder-hour convention as the other low-urgency daily hygiene jobs
    timezone:    "Africa/Lagos",
    description: "Existing-Group Migration: transitions a stale (draft/pending_member_confirmation) checkpoint to 'expired' once its expires_at (14 days from creation) has passed — closes the gap between the operator runbook's original promise and actual behavior. Idempotent conditional UPDATE; touches only group_migration_checkpoints.status, never groups/group_members/group_cycles or any ledger/transaction table.",
    timeoutMs:   2 * 60 * 1000,
    run:         () => expireStaleCheckpoints(),
  },
];

// ── Distributed lock ───────────────────────────────────────────────────────────
// The partial unique index scheduler_runs_one_active_per_job ensures only ONE
// row with status='running' can exist per job_name. A second INSERT fails with
// PostgreSQL error code 23505 (unique_violation) — we catch that and skip.

// A lock held longer than the job can legitimately run (its own timeout plus a margin) belongs to a process that has gone.
// Cleanup at startup alone is not enough: a crash followed by a quick restart leaves a recent-looking "running" row that
// the startup sweep skips, and every later run of that job would then be skipped as "already running" until the next restart.
export const STALE_LOCK_MARGIN_MS = 5 * 60 * 1000;

async function reclaimStaleLock(jobName: string, timeoutMs: number): Promise<boolean> {
  const cutoff = new Date(Date.now() - timeoutMs - STALE_LOCK_MARGIN_MS).toISOString();
  const { data, error } = await supabase
    .from("scheduler_runs")
    .update({ status: "failed", completed_at: new Date().toISOString(), errors: [`Reclaimed: still "running" after the job timeout plus margin (${Math.round((timeoutMs + STALE_LOCK_MARGIN_MS) / 60_000)} min); the process that started it is presumed gone`] })
    .eq("job_name", jobName).eq("status", "running").lt("started_at", cutoff)
    .select("id");
  if (error) { console.error(`[SCHEDULER] ${jobName} — stale lock reclaim failed:`, error.message); return false; }
  if ((data?.length ?? 0) > 0) console.error(`[SCHEDULER] ${jobName} — reclaimed a stale lock left by an earlier process; that run is recorded as failed`);
  return (data?.length ?? 0) > 0;
}

async function acquireLock(jobName: string, timeoutMs: number): Promise<string | null> {
  const insert = () => supabase
    .from("scheduler_runs")
    .insert({ job_name: jobName, status: "running", instance_id: INSTANCE_ID })
    .select("id")
    .single();
  let { data, error } = await insert();

  if (error?.code === "23505" && await reclaimStaleLock(jobName, timeoutMs)) ({ data, error } = await insert());

  if (error) {
    if (error.code === "23505") return null; // another instance holds the lock
    throw new Error(`Lock acquisition failed for ${jobName}: ${error.message}`);
  }
  return data!.id;
}

async function releaseLock(runId: string, result: JobResult, durationMs: number): Promise<void> {
  const { error } = await supabase
    .from("scheduler_runs")
    .update({
      status:       result.skipped ? "skipped" : result.success ? "completed" : "failed",
      completed_at: new Date().toISOString(),
      duration_ms:  durationMs,
      errors:       result.errors.length > 0 ? result.errors : null,
    })
    .eq("id", runId);

  if (error) console.error(`[SCHEDULER] releaseLock failed for run ${runId}:`, error.message);
}

// ── Job execution ──────────────────────────────────────────────────────────────

function normalizeResult(raw: unknown): JobResult {
  if (raw && typeof raw === "object" && "success" in raw) {
    const r = raw as { success: boolean; skipped?: boolean; errors?: string[] };
    return { success: r.success, ...(r.skipped ? { skipped: true } : {}), errors: r.errors ?? [] };
  }
  return { success: true, errors: [] };
}

function withTimeout(fn: () => Promise<unknown>, ms: number, name: string): Promise<JobResult> {
  const timeoutP = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`Job "${name}" timed out after ${ms / 1000}s`)), ms)
  );
  return Promise.race([fn().then(normalizeResult), timeoutP]);
}

// Last time each job paged the admins, to throttle repeat failures (jobAlerting.ts).
const lastJobFailureAlert = new Map<string, number>();
function pageIfEssential(jobName: string, errors: string[]): void {
  if (!shouldAlertJobFailure(jobName, Date.now(), lastJobFailureAlert)) return;
  // A page that reached nobody (or threw) must not silence the next failure for the whole throttle window: forget it so the next failure tries again.
  alertOpsAdmins("scheduled_job_failure_alert", { jobName, errors: errors.slice(0, 3) })
    .then(sent => { if (sent && sent.reachedAnyone === false) lastJobFailureAlert.delete(jobName); })
    .catch(err => { lastJobFailureAlert.delete(jobName); console.error("[OPS_ALERTS] scheduled_job_failure_alert failed:", (err as Error).message); });
}

type ExecOutcome = { skipped: true } | { skipped: false; result: JobResult; durationMs: number };

// Jobs this process is running right now. On a deploy or restart (SIGTERM) the process used to exit the moment the HTTP server
// closed, killing a reconciliation or a payout-resolution run half way and leaving its lock row 'running' until the stale-lock
// reclaim. The shutdown now waits (bounded) for these to finish first.
const runningJobs = new Map<symbol, string>();

export async function waitForRunningJobs(timeoutMs: number, pollMs = 100): Promise<{ drained: boolean; pending: string[] }> {
  const deadline = Date.now() + timeoutMs;
  while (runningJobs.size > 0 && Date.now() < deadline) await new Promise(r => setTimeout(r, pollMs));
  return { drained: runningJobs.size === 0, pending: [...runningJobs.values()] };
}

// Set when the process begins shutting down: from then on no job may START (a cron tick that fires during the drain, or a
// manual trigger, is skipped). Jobs already running are left to finish (waitForRunningJobs).
let schedulerStopped = false;
export function isSchedulerStopped(): boolean { return schedulerStopped; }

async function executeJob(job: JobDef): Promise<ExecOutcome> {
  if (schedulerStopped) {
    console.warn(`[SCHEDULER] ${job.name} — not started: the process is shutting down`);
    return { skipped: true };
  }
  const token = Symbol(job.name);
  runningJobs.set(token, job.name);
  try { return await executeJobUntracked(job); }
  finally { runningJobs.delete(token); }
}

async function executeJobUntracked(job: JobDef): Promise<ExecOutcome> {
  const startMs = Date.now();
  console.log(`[SCHEDULER] ${job.name} — acquiring lock (instance: ${INSTANCE_ID})`);

  let runId: string | null;
  try {
    runId = await acquireLock(job.name, job.timeoutMs);
  } catch (err) {
    console.error(`[SCHEDULER] ${job.name} — lock error:`, (err as Error).message);
    // The job did not run at all. For an essential job that must be visible, not just a log line.
    pageIfEssential(job.name, [`did not run: could not take its lock (${(err as Error).message})`]);
    return { skipped: true };
  }

  if (!runId) {
    console.log(`[SCHEDULER] ${job.name} — already running on another instance. Skipping.`);
    return { skipped: true };
  }

  let result: JobResult = { success: false, errors: [] };
  try {
    result = await withTimeout(() => runAsSystem(job.name, job.run), job.timeoutMs, job.name);        // everything a job writes (audit, events, provider calls) names the scheduler and shares one correlation id
    const durationMs = Date.now() - startMs;
    console.log(`[SCHEDULER] ${job.name} — ${result.skipped ? "SKIPPED" : result.success ? "OK" : "FAILED"} in ${durationMs}ms`);
    if (result.errors.length > 0) console.warn(`[SCHEDULER] ${job.name} — ${result.skipped ? "skipped:" : "partial errors:"}`, result.errors);
    if (!result.success) {
      ingestSystemEvent({
        event_type:   "scheduled_job_failed",
        source_layer: 19,
        source_table: "scheduler_runs",
        entity_type:  "scheduler_job",
        severity:     "high",
        metadata:     { jobName: job.name, errors: result.errors, durationMs },
      }).catch(err => console.error("[SYSTEM_INTELLIGENCE] scheduled_job_failed failed:", (err as Error).message));
      pageIfEssential(job.name, result.errors);
    }
    await releaseLock(runId, result, durationMs);
    return { skipped: false, result, durationMs };
  } catch (err) {
    const msg = (err as Error).message;
    result = { success: false, errors: [msg] };
    const durationMs = Date.now() - startMs;
    console.error(`[SCHEDULER] ${job.name} — unhandled error:`, msg);
    ingestSystemEvent({
      event_type:   "scheduled_job_failed",
      source_layer: 19,
      source_table: "scheduler_runs",
      entity_type:  "scheduler_job",
      severity:     "high",
      metadata:     { jobName: job.name, errors: [msg], durationMs },
    }).catch(e => console.error("[SYSTEM_INTELLIGENCE] scheduled_job_failed failed:", (e as Error).message));
    pageIfEssential(job.name, [msg]);
    await releaseLock(runId, result, durationMs);
    return { skipped: false, result, durationMs };
  }
}

// ── Abandoned run cleanup ──────────────────────────────────────────────────────
// On startup, any run that has been 'running' for more than 30 minutes is an
// orphan from a crashed instance. Mark it failed so the lock is released.

async function cleanupAbandonedRuns(): Promise<void> {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const { error } = await supabase
    .from("scheduler_runs")
    .update({
      status:       "failed",
      errors:       ["Abandoned — host process exited"],
      completed_at: new Date().toISOString(),
    })
    .eq("status", "running")
    .lt("started_at", cutoff);

  if (error) console.warn("[SCHEDULER] Startup: abandoned run cleanup failed:", error.message);
  else       console.log("[SCHEDULER] Startup: abandoned run cleanup complete.");

  await cleanupAbandonedReconciliationRuns();
}

// ── Scheduler init ─────────────────────────────────────────────────────────────

const activeTasks: ReturnType<typeof cron.schedule>[] = [];

/** Stop every cron task and refuse to start any further job. Idempotent. Called by the shared shutdown (lib/lifecycle.ts). */
export function stopScheduler(): void {
  if (!schedulerStopped) console.log("[SCHEDULER] Shutting down — stopping all cron tasks.");
  schedulerStopped = true;
  for (const t of activeTasks) {
    // node-cron's stop() may return a promise; a failure to stop one task must not stop the others or become an unhandled rejection.
    try { Promise.resolve(t.stop()).catch(err => console.error("[SCHEDULER] could not stop a cron task:", (err as Error).message)); }
    catch (err) { console.error("[SCHEDULER] could not stop a cron task:", (err as Error).message); }
  }
  activeTasks.length = 0;
}

export function startScheduler(): void {
  // LR-016 (Day 17): a second call must not register every job a second time (each job would then fire twice per tick in this process; the distributed lock only stops OVERLAPPING runs).
  if (activeTasks.length > 0) { console.warn(`[SCHEDULER] startScheduler called again while ${activeTasks.length} job(s) are already registered: ignored (no duplicate registration)`); return; }
  schedulerStopped = false;
  cleanupAbandonedRuns().catch(err =>
    console.warn("[SCHEDULER] Startup cleanup error:", (err as Error).message)
  );

  for (const job of JOBS) {
    const task = cron.schedule(
      job.schedule,
      () => {
        executeJob(job).catch(err =>
          console.error(`[SCHEDULER] Unhandled error in ${job.name}:`, (err as Error).message)
        );
      },
      { timezone: job.timezone }
    );
    activeTasks.push(task);
    console.log(`[SCHEDULER] Registered: ${job.name} | ${job.schedule} ${job.timezone}`);
  }

  // No signal handlers here: the one shutdown path (lib/lifecycle.ts) calls stopScheduler(), so a signal and an
  // unhandled-rejection exit stop the scheduler the same way, and there is a single place that decides when to exit.

  console.log(`[SCHEDULER] Active. ${JOBS.length} jobs scheduled. Instance: ${INSTANCE_ID}`);
}

// ── Manual trigger (admin) ────────────────────────────────────────────────────
// Respects the distributed lock — returns 409 if the job is already running.

export async function triggerJobNow(jobName: string): Promise<{
  triggered:   boolean;
  skipped:     boolean;
  message:     string;
  result?:     JobResult;
  durationMs?: number;
}> {
  const job = JOBS.find(j => j.name === jobName);
  if (!job) {
    return {
      triggered: false,
      skipped:   false,
      message:   `Unknown job: "${jobName}". Available: ${JOBS.map(j => j.name).join(", ")}`,
    };
  }

  if (schedulerStopped) {
    return { triggered: false, skipped: true, message: `${jobName} was not started: the process is shutting down.` };
  }
  const outcome = await executeJob(job);
  if (outcome.skipped) {
    return {
      triggered: false,
      skipped:   true,
      message:   `${jobName} is already running on another instance. Try again later.`,
    };
  }
  return {
    triggered:  true,
    skipped:    false,
    message:    outcome.result.skipped ? `${jobName} triggered and skipped (feature disabled; no check was performed).` : `${jobName} triggered and completed.`,
    result:     outcome.result,
    durationMs: outcome.durationMs,
  };
}

// ── Query helpers ──────────────────────────────────────────────────────────────

export async function getSchedulerRuns(jobName?: string, limit = 20) {
  let query = supabase
    .from("scheduler_runs")
    .select("*")
    .order("started_at", { ascending: false })
    .limit(limit);

  if (jobName) query = query.eq("job_name", jobName);
  const { data } = await query;
  return data ?? [];
}

export async function getSchedulerStatus() {
  // One "latest run" lookup per job. The previous version read every run from the
  // last 7 days in one un-paged query, which stops at 1,000 rows; the three
  // every-minute jobs alone write ~4,300 runs a day, so daily and weekly jobs
  // fell outside the page and looked as if they had never run.
  const latestByJob: Record<string, unknown> = {};
  await Promise.all(JOBS.map(async (j) => {
    const { data } = await supabase
      .from("scheduler_runs")
      .select("job_name, status, started_at, completed_at, duration_ms, errors, instance_id")
      .eq("job_name", j.name)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    latestByJob[j.name] = data ?? null;
  }));

  return JOBS.map(j => ({
    name:        j.name,
    schedule:    j.schedule,
    timezone:    j.timezone,
    description: j.description,
    lastRun:     (latestByJob[j.name] ?? null) as { job_name: string; status: string; started_at: string; completed_at: string | null; duration_ms: number | null; errors: unknown; instance_id: string | null } | null,
  }));
}
