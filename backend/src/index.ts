// Pinned before any other import — CHiUBA's entire product (contribution due
// dates, grace periods, reminder timing, "same calendar day" classification
// in groups.ts/groupCycles.ts) is Enugu/WAT-relative. JS Date's local-time
// methods (toDateString, setDate, setMonth, etc.) resolve against whatever
// timezone the host OS/process happens to be in — never guaranteed to be WAT
// on any given server, container, or developer machine. Confirmed live: Node
// re-reads process.env.TZ dynamically on every call (not cached at startup),
// so setting it here, this early, is sufficient to make every Date
// computation in the app WAT-correct regardless of where it's actually
// deployed. dotenv's default behavior never overwrites an already-set
// process.env value, so this can't be silently overridden by a stray TZ line
// in .env.
process.env.TZ = "Africa/Lagos";

import "dotenv/config";
import "./lib/bootEnvironment"; // ── declares production when EITHER NODE_ENV or APP_ENV says so, before anything reads NODE_ENV
import { validateEnv } from "./lib/env";
import { assertTestOriginClosedInProduction } from "./lib/testOriginPolicy";
validateEnv(); // ── Layer 19: crash fast if env is broken, before any other import runs

import { enforceEnvironmentIsolation, developerToolsAllowed } from "./lib/environmentIsolation";
enforceEnvironmentIsolation(); // ── Developer Edition / Production isolation: refuse a boot that mixes environments

import { runProductionReadinessGate } from "./lib/productionReadinessGate";
runProductionReadinessGate(); // ── Phase 9: refuse a production boot with unresolved go-live blockers

import express from "express";
import { installGlobalJsonParser } from "./lib/bodyParsers";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import { authMiddleware, requireAdmin } from "./middleware/auth";
import consentRightsRoutes from "./routes/consentRights";
import { generalLimiter, authLimiter, adminLimiter } from "./middleware/rateLimiter";
import { requestId, requestLogger } from "./middleware/requestLogger";
import { requestContextMiddleware } from "./lib/requestContext";
import { globalErrorHandler } from "./middleware/errorHandler";
import { logger, installProductionConsoleCapture } from "./lib/logger";
installProductionConsoleCapture(); // production only: stray console.* calls become redacted, structured JSON lines
import { parseTrustProxy } from "./lib/trustProxy";
import { registerHealthRoutes } from "./lib/healthRoutes";
import { configureServerTimeouts } from "./lib/serverTimeouts";
import { supabase } from "./lib/supabase";

import authRoutes from "./routes/auth";
import authPinRoutes from "./routes/authPin";
import deviceReplacementRoutes from "./routes/deviceReplacement";
import phoneChangeRoutes from "./routes/phoneChange";
import adminRecoveryRoutes from "./routes/adminRecovery";
import adminTraceRoutes from "./routes/adminTrace";
import adminRetentionRoutes from "./routes/adminRetention";
import adminMoneyIntegrityRoutes from "./routes/adminMoneyIntegrity";
import adminOperatingFundsRoutes from "./routes/adminOperatingFunds";
import adminProviderReconciliationRoutes from "./routes/adminProviderReconciliation";
import adminAuditOpsRoutes from "./routes/adminAuditOps";
import adminStaffRoutes from "./routes/adminStaff";
import adminStaffIdentityPilotRoutes from "./routes/adminStaffIdentityPilot";
import staffActivationRoutes from "./routes/staffActivation";
import lostNumberRoutes from "./routes/lostNumber";
import transactionPinRoutes from "./routes/transactionPin";
import transactionAuthRoutes from "./routes/transactionAuth";
import walletRoutes from "./routes/wallet";
import groupRoutes from "./routes/groups";
import groupCycleStatusRoutes from "./routes/groupCycleStatus";
import invitePublicRoutes from "./routes/invitePublic";
import utilitiesRoutes from "./routes/utilities";
import adminRoutes from "./routes/admin";
import adminOpsRoutes from "./routes/adminOps";
import adminMonitoringRoutes from "./routes/adminMonitoring";
import { requestMetricsMiddleware } from "./lib/monitoring/appMetrics";
import { startMonitoring } from "./lib/monitoring/monitoringService";
import adminMfaRoutes from "./routes/adminMfa";
import supportRoutes from "./routes/support";
import notificationRoutes, { pushTokenReleaseRouter } from "./routes/notifications";
import referralRoutes from "./routes/referrals";
import webhookRoutes from "./routes/webhooks";
import supabaseHookRoutes from "./routes/supabaseHooks";
import { paymentProvider } from "./lib/payments";
import { processPendingEvents, getPendingEventCount } from "./lib/eventProcessor";
import {
  runTreasurySnapshot,
  getCurrentHealth,
  getRecentMetrics,
  getRecentLiquidityEvents,
  getRecentIntelligence,
  getTreasuryAccounts,
  getActiveReserves,
  getPendingForecasts,
  ensureTreasuryAccounts,
} from "./lib/treasury";
import {
  runReconciliation,
  getRecentRuns,
  getRunDetails,
  resolveMismatch,
  getSettlementState,
  getUnreconciledTransactions,
  getDisputedTransactions,
  getOpenMismatches,
  type RunType,
} from "./lib/reconciliation";
import { getAdminActions, hasPermission } from "./lib/security";
import { newAuditKey, auditBestEffort } from "./lib/auditReliable";
import { unknownComponents } from "./lib/healthScoring";
import { installAdminGuards } from "./middleware/adminGuard";
import { requireAdminPermission } from "./middleware/requireAdminPermission";
import { requireManageSystem } from "./middleware/requireManageSystem";
import { recordCrash, recordStartup } from "./lib/crashReporting";
import { buildInfo } from "./lib/buildInfo";
import {
  startScheduler,
  stopScheduler,
  triggerJobNow,
  getSchedulerRuns,
  getSchedulerStatus,
  waitForRunningJobs,
} from "./lib/scheduler";
import { createLifecycle, closeHttpServer } from "./lib/lifecycle";
import { setCriticalFailureReporter, waitForBackgroundTasks } from "./lib/backgroundTask";
import {
  getCurrentMetrics,
  getMetricsHistory,
  computeSystemMetrics,
  ingestSystemEvent,
  getRecentSystemEvents,
  updateSystemEventStatus,
  getRiskClusters,
  getRiskCluster,
  resolveRiskCluster,
  detectRiskClusters,
  runSystemIntelligence,
} from "./lib/systemIntelligence";
import {
  computeFinancialIdentity,
  computeAllFinancialIdentities,
  getFinancialIdentity,
  getFinancialIdentityHistory,
  getFinancialIdentityEvidence,
  getFinancialIdentitySnapshots,
  getFinancialIdentityTraits,
} from "./lib/financialIdentity";
import {
  getCurrentState,
  transitionState,
  getStateHistory,
  emitStateEvent,
  getStateEvents,
  getSystemStatus,
  isMaintenanceMode,
  VALID_STATES,
} from "./lib/maintenanceMode";
import {
  runDailyAnalytics,
  getPlatformKPIs,
  getGroupKPIs,
  getGroupFourTrades,
  getRecentFinancialIntelligence,
  getRecentCommunityIntelligence,
  getRecentUserIntelligence,
  getRecentTrustIntelligence,
  getUserTrustHistory,
  computeFinancialMetrics,
  computeUserMetrics,
  computeCommunityMetrics,
  computeTrustMetrics,
  checkLedgerInvariants,
  getFraudTrends,
  getPlatformRecoveryRate,
  getGroupHealthKPIs,
  getLedgerInvariants,
  getLatestInvariantStatus,
} from "./lib/analytics";
import {
  runProductAnalytics,
  getProductMetrics,
  getFunnelMetrics,
  getUserJourney,
  createFunnel,
  listFunnels,
  setFunnelActive,
} from "./lib/productAnalytics";
import {
  createExperiment,
  listExperiments,
  setExperimentStatus,
  getExperimentResults,
  runExperimentAnalytics,
} from "./lib/experiments";
import {
  getPredictionAccuracy,
  getUnresolvedPredictions,
  getPredictionsForEntity,
} from "./lib/predictions";
import productAnalyticsRoutes from "./routes/productAnalytics";

const app = express();
const PORT = process.env.PORT ?? 3000;

// Behind a hosting platform's load balancer, req.ip is the balancer unless Express is told how many proxies to trust, which would
// make the per-IP rate limits ONE bucket for every customer. TRUST_PROXY (a hop count, usually 1) fixes that; an invalid value
// has already been refused at boot (env.ts). See lib/trustProxy.ts.
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
if (trustProxy.ok && trustProxy.value !== undefined) app.set("trust proxy", trustProxy.value);
else if (process.env.NODE_ENV === "production") {
  logger.warn("TRUST_PROXY is not set: if this process sits behind a load balancer, every customer shares one rate-limit bucket (set TRUST_PROXY=1)");
}

// ── Layer 19: Infrastructure middleware (innermost — runs first) ───────────────
app.use(requestId);       // stamp every request with a traceable UUID
app.use(requestContextMiddleware);   // carry request id + actor to the audit trail, events and provider telemetry
app.use(requestLogger);   // log method + path + status + duration
app.use(requestMetricsMiddleware());   // in-memory counts and latency histogram for the operations monitoring page (no request content stored; health probes excluded)
app.use(compression());   // gzip — critical for mobile on Nigerian networks

// ── Layer 18: Security ────────────────────────────────────────────────────────
app.use(helmet());
// CORS is a browser-only control. The native app and provider webhooks send no
// Origin header and are never affected; the only real browser client is the ops
// dashboard. Production allows only CORS_ALLOWED_ORIGINS (comma-separated,
// e.g. the deployed ops-dashboard URL); outside production any localhost origin
// is also allowed so local dashboards / Expo web keep working.
const allowedCorsOrigins = (process.env.CORS_ALLOWED_ORIGINS ?? "")
  .split(",").map((o: string) => o.trim()).filter(Boolean);
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedCorsOrigins.includes(origin)) return callback(null, true);
    if (process.env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
}));
// verify stashes the exact raw bytes on req.rawBody — needed by
// /webhooks/:provider to check a provider's signature against what it
// actually signed, since the parsed-then-reserialized body can differ
// byte-for-byte from the original (key order, whitespace, number formatting).
// 1 MB JSON cap everywhere (blast-radius control); the liveness selfie upload alone parses its own, larger body inside its route after authentication
// (lib/bodyParsers.ts).
installGlobalJsonParser(app);

// Global rate limiter: 200 req/min per IP
app.use(generalLimiter);

// Strict rate limit on auth endpoints (brute-force + OTP enumeration protection)
// The authenticated PIN / phone-change routes and the onboarding-status read are NOT counted here: they require a valid session and are protected by per-ACCOUNT limits
// (PIN lockout, phone-change allowances), whereas a per-IP budget would let one shared network (a market Wi-Fi) block customers from their own PIN check.
const PER_ACCOUNT_LIMITED = (p: string) => p.startsWith("/pin/") || p.startsWith("/tx-pin/") || p.startsWith("/tx-auth/") || p.startsWith("/phone-change/") || p === "/onboarding-status";
app.use("/auth", (req, res, next) => (PER_ACCOUNT_LIMITED(req.path) ? next() : authLimiter(req, res, next)));

// Admin guard chain (JWT + active admin + second factor + rate limit, and the
// manage_system permission for mutating job/analytics/reconciliation/treasury
// routes). Defined in middleware/adminGuard.ts so tests use the same wiring.
installAdminGuards(app);

// ── Shutdown / crash policy (one place: lib/lifecycle.ts) ──────────────────────
// SIGTERM/SIGINT drain then exit 0; an unhandled rejection drains (10 s) then exits 1; an uncaught exception exits 1 at once.
// `server` is created further down; the closures only run at shutdown, long after it exists.
const lifecycle = createLifecycle({
  closeServer:            (done) => closeHttpServer(server, done),
  stopScheduler,
  waitForJobs:            waitForRunningJobs,
  waitForBackgroundTasks,
  recordCrash,
  log:                    logger,
  exit:                   (code) => process.exit(code),
});
// A critical background task that fails is also written to the system-event table, not only the log.
setCriticalFailureReporter((task, message) => ingestSystemEvent({
  event_type: "background_task_failed", source_layer: 19, entity_type: "background_task", severity: "high",
  metadata: { task, message },
}));
// While draining, tell keep-alive clients to close the connection so they do not hold the shutdown open.
app.use((_req, res, next) => { if (lifecycle.isDraining()) res.setHeader("Connection", "close"); next(); });

// ── Health check (public — no auth) ───────────────────────────────────────────
// /health = readiness (database answered, within a bound; never returns the database's error text). /health/live = liveness (no
// database). Point the uptime monitor at /health and the host's restart check at /health/live. See lib/healthRoutes.ts.
registerHealthRoutes(app, {
  dbCheck:  () => supabase.from("profiles").select("user_id").limit(1),
  provider: () => ({ name: paymentProvider.name, mock: paymentProvider.isMockMode() }),
  version:  () => buildInfo().gitSha,
  logError: (message, context) => logger.error(message, context),
  isDraining: () => lifecycle.isDraining(),   // 503 "draining" once shutdown has begun, so the load balancer / monitor stops routing here
});

// ── Invitation link routing (public — no auth, no database) ──────────────────
// The store redirect and the iOS/Android link-association files for https://chiuba.com/invite/<token>. See routes/invitePublic.ts.
app.use(invitePublicRoutes);

// ── Event processing endpoints (internal / admin use only) ───────────────────
// POST /events/process — advance pending events to processed state
// GET  /events/pending-count — observability: how many events are stuck
app.post("/events/process", async (_req, res) => {
  try {
    const result = await processPendingEvents(200);
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Event processing failed" });
  }
});

app.get("/events/pending-count", async (_req, res) => {
  try {
    const count = await getPendingEventCount(5);
    res.json({ success: true, pendingOlderThan5Min: count, healthy: count < 50 });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to count pending events" });
  }
});

// ── Reconciliation endpoints (internal / admin use only) ─────────────────────
// POST /reconciliation/run          — run one or all checks
// GET  /reconciliation/runs         — list recent runs
// GET  /reconciliation/runs/:runId  — run details + items + mismatches
// POST /reconciliation/mismatches/:mismatchId/resolve — mark mismatch resolved

app.post("/reconciliation/run", async (req, res) => {
  const { runType = "full" } = req.body as { runType?: RunType };
  const validTypes: RunType[] = ["full", "ledger_balance", "transaction_state", "group_pool", "provider_settlement", "unbalanced_transaction", "hash_chain_integrity"];
  if (!validTypes.includes(runType)) {
    res.status(400).json({ error: `runType must be one of: ${validTypes.join(", ")}` });
    return;
  }
  try {
    const summary = await runReconciliation(runType);
    const statusCode = summary.criticalCount > 0 ? 200 : 200; // always 200 — caller inspects criticalCount
    res.status(statusCode).json({ success: true, ...summary });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Reconciliation failed" });
  }
});

app.get("/reconciliation/mismatches", async (req, res) => {
  const { severity, limit } = req.query as Record<string, string | undefined>;
  const validSeverities = ["low", "medium", "high", "critical"];
  if (severity && !validSeverities.includes(severity)) {
    res.status(400).json({ error: `severity must be one of: ${validSeverities.join(", ")}` });
    return;
  }
  try {
    const mismatches = await getOpenMismatches({
      severity: severity as "low" | "medium" | "high" | "critical" | undefined,
      limit: limit ? Math.min(500, parseInt(limit) || 100) : undefined,
    });
    res.json({ success: true, count: mismatches.length, mismatches });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch open mismatches" });
  }
});

app.get("/reconciliation/runs", async (_req, res) => {
  try {
    const runs = await getRecentRuns(20);
    res.json({ success: true, runs });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch runs" });
  }
});

app.get("/reconciliation/runs/:runId", async (req, res) => {
  try {
    const details = await getRunDetails(req.params.runId);
    if (!details.run) {
      res.status(404).json({ error: "Run not found" });
      return;
    }
    res.json({ success: true, ...details });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch run details" });
  }
});

app.post("/reconciliation/mismatches/:mismatchId/resolve", async (req, res) => {
  // resolvedBy comes from the authenticated admin's own JWT (req.userId),
  // never from the request body: a client-supplied actor field would let any
  // admin misattribute a resolution to someone else in the audit trail.
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!reason) {
    res.status(400).json({ error: "A reason is required to resolve a mismatch" });
    return;
  }
  try {
    await resolveMismatch(req.params.mismatchId, req.userId, reason);
    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "resolve_reconciliation_mismatch", targetEntityType: "reconciliation_mismatch",
      targetEntityId: req.params.mismatchId, afterState: { resolved: true }, reason,
    });
    res.json({ success: true, message: "Mismatch marked resolved" });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to resolve mismatch";
    res.status(/not found|already resolved/i.test(message) ? 404 : 500).json({ error: message });
  }
});

// ── Settlement state endpoints (authoritative reconciliation status) ───────────
// GET /reconciliation/settlement/:transactionId — get single transaction settlement state
// GET /reconciliation/unreconciled             — all unreconciled transactions
// GET /reconciliation/disputed                 — all disputed transactions

app.get("/reconciliation/settlement/:transactionId", async (req, res) => {
  try {
    const state = await getSettlementState(req.params.transactionId);
    if (!state) {
      res.status(404).json({ error: "No settlement state found for this transaction — run reconciliation first" });
      return;
    }
    res.json({ success: true, settlement: state });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch settlement state" });
  }
});

app.get("/reconciliation/unreconciled", async (_req, res) => {
  try {
    const transactions = await getUnreconciledTransactions();
    res.json({ success: true, count: transactions.length, transactions });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch unreconciled transactions" });
  }
});

app.get("/reconciliation/disputed", async (_req, res) => {
  try {
    const transactions = await getDisputedTransactions();
    res.json({ success: true, count: transactions.length, transactions });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch disputed transactions" });
  }
});

// ── Treasury & Liquidity endpoints (internal / admin use only) ───────────────
// POST /treasury/snapshot      — run full snapshot: health + metrics + intelligence
// GET  /treasury/health        — current liquidity health
// GET  /treasury/metrics       — recent daily metrics (last 30 days)
// GET  /treasury/events        — recent liquidity events
// GET  /treasury/intelligence  — recent intelligence insights
// GET  /treasury/accounts      — current treasury account balances

app.post("/treasury/snapshot", async (_req, res) => {
  try {
    const result = await runTreasurySnapshot();
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Treasury snapshot failed" });
  }
});

app.get("/treasury/health", async (_req, res) => {
  try {
    const health = await getCurrentHealth();
    res.json({ success: true, health });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch treasury health" });
  }
});

app.get("/treasury/metrics", async (_req, res) => {
  try {
    const metrics = await getRecentMetrics(30);
    res.json({ success: true, metrics });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch metrics" });
  }
});

app.get("/treasury/events", async (_req, res) => {
  try {
    const events = await getRecentLiquidityEvents(50);
    res.json({ success: true, events });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch liquidity events" });
  }
});

app.get("/treasury/intelligence", async (_req, res) => {
  try {
    const intelligence = await getRecentIntelligence(20);
    res.json({ success: true, intelligence });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch intelligence" });
  }
});

app.get("/treasury/accounts", async (_req, res) => {
  try {
    const accounts = await getTreasuryAccounts();
    res.json({ success: true, accounts });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch treasury accounts" });
  }
});

app.get("/treasury/reserves", async (_req, res) => {
  try {
    const reserves = await getActiveReserves();
    const totalLocked = reserves.reduce((s, r) => s + (r.amount ?? 0), 0);
    res.json({ success: true, count: reserves.length, totalLocked, reserves });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch settlement reserves" });
  }
});

app.get("/treasury/forecasts", async (_req, res) => {
  try {
    const forecasts = await getPendingForecasts();
    const totalExpected = forecasts.reduce((s, f) => s + (f.expected_amount ?? 0), 0);
    res.json({ success: true, count: forecasts.length, totalExpected, forecasts });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch settlement forecasts" });
  }
});

// ── Analytics & Intelligence endpoints (Layer 15) ────────────────────────────
// POST /analytics/run                          — run full daily analytics pipeline
// POST /analytics/run/financial                — compute financial metrics only
// POST /analytics/run/users                    — compute user metrics only
// POST /analytics/run/community                — compute community metrics only (all groups)
// POST /analytics/run/community/:groupId       — compute community metrics for one group
// POST /analytics/run/trust                    — compute trust metrics only
// GET  /analytics/kpis                         — platform KPIs (financial + user, last 30d)
// GET  /analytics/groups/:groupId              — group KPIs + four-trade breakdown
// GET  /analytics/groups/:groupId/trades       — four-trade breakdown for a specific date
// GET  /analytics/intelligence/financial       — recent financial insights
// GET  /analytics/intelligence/community       — recent community/group insights
// GET  /analytics/intelligence/users           — recent user behavior insights
// GET  /analytics/intelligence/trust           — recent trust network insights
// GET  /analytics/trust/:userId                — per-user trust score history

app.post("/analytics/run", async (req, res) => {
  const { date } = req.body as { date?: string };
  try {
    const result = await runDailyAnalytics(date);
    res.json({ success: result.success, errors: result.errors });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Analytics run failed" });
  }
});

app.post("/analytics/run/financial", async (req, res) => {
  const { date } = req.body as { date?: string };
  try {
    await computeFinancialMetrics(date);
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.post("/analytics/run/users", async (req, res) => {
  const { date } = req.body as { date?: string };
  try {
    await computeUserMetrics(date);
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.post("/analytics/run/community", async (req, res) => {
  const { date } = req.body as { date?: string };
  try {
    await computeCommunityMetrics(undefined, date);
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.post("/analytics/run/community/:groupId", async (req, res) => {
  const { date } = req.body as { date?: string };
  try {
    await computeCommunityMetrics(req.params.groupId, date);
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.post("/analytics/run/trust", async (req, res) => {
  const { date } = req.body as { date?: string };
  try {
    await computeTrustMetrics(date);
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.get("/analytics/kpis", async (req, res) => {
  const days = parseInt(req.query.days as string) || 30;
  try {
    const data = await getPlatformKPIs(Math.min(90, Math.max(1, days)));
    res.json({ success: true, ...data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch KPIs" });
  }
});

app.get("/analytics/groups/:groupId", async (req, res) => {
  try {
    const data = await getGroupKPIs(req.params.groupId);
    if (!data.group) {
      res.status(404).json({ error: "Group not found" });
      return;
    }
    res.json({ success: true, ...data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch group KPIs" });
  }
});

app.get("/analytics/groups/:groupId/trades", async (req, res) => {
  const date = req.query.date as string | undefined;
  try {
    const trades = await getGroupFourTrades(req.params.groupId, date);
    res.json({ success: true, groupId: req.params.groupId, date: date ?? new Date().toISOString().slice(0, 10), trades });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch four trades" });
  }
});

app.get("/analytics/intelligence/financial", async (_req, res) => {
  try {
    const data = await getRecentFinancialIntelligence(20);
    res.json({ success: true, intelligence: data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.get("/analytics/intelligence/community", async (_req, res) => {
  try {
    const data = await getRecentCommunityIntelligence(20);
    res.json({ success: true, intelligence: data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.get("/analytics/intelligence/users", async (_req, res) => {
  try {
    const data = await getRecentUserIntelligence(20);
    res.json({ success: true, intelligence: data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.get("/analytics/intelligence/trust", async (_req, res) => {
  try {
    const data = await getRecentTrustIntelligence(20);
    res.json({ success: true, intelligence: data });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

app.get("/analytics/trust/:userId", async (req, res) => {
  const days = parseInt(req.query.days as string) || 30;
  try {
    const history = await getUserTrustHistory(req.params.userId, Math.min(90, days));
    res.json({ success: true, userId: req.params.userId, history });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch trust history" });
  }
});

// GET  /analytics/groups/:groupId/health  — five per-group health KPIs
app.get("/analytics/groups/:groupId/health", async (req, res) => {
  try {
    const kpis = await getGroupHealthKPIs(req.params.groupId);
    res.json({ success: true, groupId: req.params.groupId, kpis });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to compute group health KPIs" });
  }
});

// GET  /analytics/recovery  — platform-level recovery rate
app.get("/analytics/recovery", async (req, res) => {
  const days = parseInt(req.query.days as string) || 30;
  try {
    const rate = await getPlatformRecoveryRate(Math.min(90, days));
    res.json({ success: true, ...rate });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to compute recovery rate" });
  }
});

// GET  /analytics/fraud      — fraud flag trends (reads Layer 7 fraud_flags)
app.get("/analytics/fraud", async (req, res) => {
  const days = parseInt(req.query.days as string) || 30;
  try {
    const trends = await getFraudTrends(Math.min(90, days));
    res.json({ success: true, ...trends });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch fraud trends" });
  }
});

// POST /analytics/run/invariants  — run ledger invariant checks immediately
app.post("/analytics/run/invariants", async (_req, res) => {
  try {
    await checkLedgerInvariants();
    const status = await getLatestInvariantStatus();
    res.json({ success: true, invariants: status });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Invariant check failed" });
  }
});

// GET  /analytics/invariants         — recent invariant check results
// GET  /analytics/invariants/status  — latest status per invariant type
app.get("/analytics/invariants", async (req, res) => {
  const limit = parseInt(req.query.limit as string) || 20;
  try {
    const records = await getLedgerInvariants(Math.min(100, limit));
    res.json({ success: true, records });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch invariant records" });
  }
});

app.get("/analytics/invariants/status", async (_req, res) => {
  try {
    const status = await getLatestInvariantStatus();
    const allOk  = Object.values(status).every(v => v.status === "ok");
    res.json({ success: true, allOk, invariants: status });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch invariant status" });
  }
});

// ── Product Analytics (Layer 15 extension, admin only) ────────────────────────
// GET  /analytics/product/metrics             — daily screen/feature usage
// GET  /analytics/product/funnels             — list funnel definitions
// POST /analytics/product/funnels             — create a funnel
// PATCH /analytics/product/funnels/:id/active — enable/disable a funnel
// GET  /analytics/product/funnels/:id/metrics — daily per-step results
// GET  /analytics/product/journey/:userId     — one user's chronological product events
// POST /analytics/product/run                 — manual trigger (also runs daily via scheduler)

app.get("/analytics/product/metrics", async (req, res) => {
  try {
    const days = req.query.days ? Number(req.query.days) : 30;
    res.json({ success: true, metrics: await getProductMetrics(days) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch product metrics" });
  }
});

app.get("/analytics/product/funnels", async (_req, res) => {
  try {
    res.json({ success: true, funnels: await listFunnels() });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch funnels" });
  }
});

app.post("/analytics/product/funnels", async (req, res) => {
  const { name, description, steps } = req.body;
  if (!name || !Array.isArray(steps) || steps.length === 0) {
    res.status(400).json({ error: "name and a non-empty steps array are required" });
    return;
  }
  try {
    const funnelId = await createFunnel(name, description ?? null, steps);
    res.status(201).json({ success: true, funnelId });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create funnel" });
  }
});

app.patch("/analytics/product/funnels/:funnelId/active", async (req, res) => {
  const { isActive } = req.body;
  if (typeof isActive !== "boolean") {
    res.status(400).json({ error: "isActive (boolean) is required" });
    return;
  }
  try {
    await setFunnelActive(req.params.funnelId, isActive);
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update funnel" });
  }
});

app.get("/analytics/product/funnels/:funnelId/metrics", async (req, res) => {
  try {
    const days = req.query.days ? Number(req.query.days) : 30;
    res.json({ success: true, metrics: await getFunnelMetrics(req.params.funnelId, days) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch funnel metrics" });
  }
});

app.get("/analytics/product/journey/:userId", async (req, res) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    res.json({ success: true, journey: await getUserJourney(req.params.userId, limit) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch user journey" });
  }
});

app.post("/analytics/product/run", async (req, res) => {
  try {
    const result = await runProductAnalytics(req.body?.date);
    res.json({ success: result.success, errors: result.errors });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Product analytics run failed" });
  }
});

// ── Experiment Analytics (Layer 15 extension, admin only) ─────────────────────
// Dormant infrastructure — no real experiment exists yet. See RECOMMENDATIONS.md.
// GET  /analytics/experiments                    — list experiment registry
// POST /analytics/experiments                    — create an experiment (starts in "draft")
// PATCH /analytics/experiments/:id/status         — draft → running → completed → archived
// GET  /analytics/experiments/:id/results         — daily per-variant conversion results

app.get("/analytics/experiments", async (_req, res) => {
  try {
    res.json({ success: true, experiments: await listExperiments() });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch experiments" });
  }
});

app.post("/analytics/experiments", async (req, res) => {
  const { name, description, variants, conversionEventType } = req.body;
  if (!name || !Array.isArray(variants) || variants.length === 0 || !conversionEventType) {
    res.status(400).json({ error: "name, a non-empty variants array, and conversionEventType are required" });
    return;
  }
  try {
    const experimentId = await createExperiment({ name, description, variants, conversionEventType });
    res.status(201).json({ success: true, experimentId });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to create experiment" });
  }
});

app.patch("/analytics/experiments/:experimentId/status", async (req, res) => {
  const { status } = req.body;
  if (!["draft", "running", "completed", "archived"].includes(status)) {
    res.status(400).json({ error: "status must be draft, running, completed, or archived" });
    return;
  }
  try {
    await setExperimentStatus(req.params.experimentId, status);
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update experiment status" });
  }
});

app.get("/analytics/experiments/:experimentId/results", async (req, res) => {
  try {
    const days = req.query.days ? Number(req.query.days) : 30;
    res.json({ success: true, results: await getExperimentResults(req.params.experimentId, days) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch experiment results" });
  }
});

// ── Prediction Intelligence (Layer 15 extension, admin only) ──────────────────
// GET /analytics/predictions/accuracy/:predictionType — accuracy trend over time
// GET /analytics/predictions/unresolved               — open predictions awaiting an outcome
// GET /analytics/predictions/entity/:entityType/:entityId — prediction history for one entity

app.get("/analytics/predictions/accuracy/:predictionType", async (req, res) => {
  try {
    const days = req.query.days ? Number(req.query.days) : 90;
    res.json({ success: true, accuracy: await getPredictionAccuracy(req.params.predictionType, days) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch prediction accuracy" });
  }
});

app.get("/analytics/predictions/unresolved", async (req, res) => {
  try {
    const predictionType = req.query.predictionType as string | undefined;
    res.json({ success: true, predictions: await getUnresolvedPredictions(predictionType) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch unresolved predictions" });
  }
});

app.get("/analytics/predictions/entity/:entityType/:entityId", async (req, res) => {
  try {
    res.json({ success: true, predictions: await getPredictionsForEntity(req.params.entityType, req.params.entityId) });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch entity predictions" });
  }
});

// ── Security & Audit endpoints (admin only — guard applied via app.use above) ─
// GET  /security/admin-actions               — audit trail of all admin actions
// GET  /security/admin-actions/:entityId     — audit trail for a specific entity
// POST /security/admin-actions               — log an admin action manually (Layer 16 use)

app.use(["/security"], authMiddleware, requireAdmin, adminLimiter);

// Administrator authority, Step 1 (Day 27): both audit-trail READS now need log_actions (the key POST /security/admin-actions and GET /admin/audit already use); they used to be open to any active administrator.
app.get("/security/admin-actions", requireAdminPermission("log_actions"), async (req, res) => {
  const { actor, entity, type, limit: rawLimit } = req.query as Record<string, string | undefined>;
  try {
    const actions = await getAdminActions({
      actorId:        actor,
      targetEntityId: entity,
      actionType:     type,
      limit:          Math.min(200, parseInt(rawLimit ?? "50") || 50),
    });
    res.json({ success: true, count: actions.length, actions });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch admin actions" });
  }
});

app.get("/security/admin-actions/:entityId", requireAdminPermission("log_actions"), async (req, res) => {
  try {
    const actions = await getAdminActions({ targetEntityId: String(req.params.entityId) });
    res.json({ success: true, count: actions.length, actions });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch admin actions" });
  }
});

// Stage 3 (Batch 3): this route is CLOSED. It let any holder of log_actions write an arbitrary audit entry (a caller-chosen action type), i.e. forge the audit trail. Audit entries are
// written only by the system, at the moment an action happens. Nothing in the repository or the apps called it. The reads above are unchanged.
app.post("/security/admin-actions", async (_req, res) => {
  res.status(410).json({ error: "Writing audit entries by hand is not permitted. Audit entries are recorded by the system when an action happens.", code: "AUDIT_WRITE_CLOSED" });
});

// ── Scheduler endpoints (internal / admin use only) ──────────────────────────
// GET  /scheduler/status           — current job definitions + last run per job
// GET  /scheduler/runs             — run history (?job=name&limit=20)
// POST /scheduler/trigger/:jobName — manually trigger a job (respects distributed lock)

app.get("/scheduler/status", async (_req, res) => {
  try {
    const jobs = await getSchedulerStatus();
    res.json({ success: true, instance: `${process.pid}`, jobs });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch scheduler status" });
  }
});

app.get("/scheduler/runs", async (req, res) => {
  const { job, limit: rawLimit } = req.query as { job?: string; limit?: string };
  const limit = Math.min(100, parseInt(rawLimit ?? "20") || 20);
  try {
    const runs = await getSchedulerRuns(job, limit);
    res.json({ success: true, count: runs.length, runs });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch scheduler runs" });
  }
});

app.post("/scheduler/trigger/:jobName", async (req, res) => {
  try {
    const result = await triggerJobNow(req.params.jobName);
    if (!result.triggered && !result.skipped) {
      res.status(404).json(result);
      return;
    }
    if (result.skipped) {
      res.status(409).json(result);
      return;
    }
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Trigger failed" });
  }
});

// ── Layer 20: System Intelligence & Observability ─────────────────────────────
// All endpoints admin-guarded via the app.use block above.

// system_state_metrics
// GET  /system/metrics         — latest computed health snapshot
// GET  /system/metrics/history — recent history (default 48 entries)
// POST /system/metrics/compute — trigger an immediate metrics computation

app.get("/system/metrics", async (_req, res) => {
  try {
    const metrics = await getCurrentMetrics();
    // Nulls mean "unknown", not healthy. Staleness is reported so a stopped
    // metrics job cannot leave an old snapshot looking current.
    const ageMs = metrics ? Date.now() - new Date(metrics.last_updated_at as string).getTime() : null;
    res.json({
      success: true,
      metrics,
      dataStatus: {
        hasSnapshot: !!metrics,
        ageSeconds: ageMs === null ? null : Math.round(ageMs / 1000),
        stale: ageMs === null ? true : ageMs > 2 * 3600000,
        unknownComponents: metrics ? unknownComponents(metrics as never) : [],
      },
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch metrics" });
  }
});

app.get("/system/metrics/history", async (req, res) => {
  const limit = Math.min(200, parseInt(req.query.limit as string) || 48);
  try {
    const history = await getMetricsHistory(limit);
    res.json({ success: true, count: history.length, history });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch metrics history" });
  }
});

app.post("/system/metrics/compute", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system")) {
    res.status(403).json({ error: "Missing permission: manage_system" });
    return;
  }
  try {
    const metrics = await computeSystemMetrics();
    res.json({ success: true, metrics });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to compute metrics" });
  }
});

// system_events_aggregated
// GET   /system/events                — list events (filters: severity, status, source_layer, entity_type)
// POST  /system/events                — ingest a system event manually
// PATCH /system/events/:id/status     — acknowledge or resolve an event

app.get("/system/events", async (req, res) => {
  const { severity, status, source_layer, entity_type, limit: rawLimit } =
    req.query as Record<string, string | undefined>;
  try {
    const events = await getRecentSystemEvents({
      severity,
      status,
      source_layer: source_layer !== undefined ? parseInt(source_layer) : undefined,
      entity_type,
      limit: rawLimit ? Math.min(200, parseInt(rawLimit)) : 50,
    });
    res.json({ success: true, count: events.length, events });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch system events" });
  }
});

app.post("/system/events", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system")) {
    res.status(403).json({ error: "Missing permission: manage_system" });
    return;
  }
  const { event_type, source_layer, source_table, entity_type, entity_id, severity, metadata } =
    req.body as {
      event_type:    string;
      source_layer:  number;
      source_table?: string;
      entity_type?:  string;
      entity_id?:    string;
      severity?:     "low" | "medium" | "high" | "critical";
      metadata?:     Record<string, unknown>;
    };

  if (!event_type || source_layer === undefined) {
    res.status(400).json({ error: "event_type and source_layer are required" });
    return;
  }

  try {
    await ingestSystemEvent({ event_type, source_layer, source_table, entity_type, entity_id, severity, metadata });
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to ingest event" });
  }
});

app.patch("/system/events/:id/status", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system")) {
    res.status(403).json({ error: "Missing permission: manage_system" });
    return;
  }
  const { status } = req.body as { status?: string };
  // Must match system_events_aggregated_status_check exactly — verified live
  // against the real DB constraint (open/investigating/resolved). "acknowledged"
  // was never a valid value here; it passed this route's old allow-list but
  // was always rejected by the DB with a raw 23514 surfaced as a confusing 500.
  const allowed = ["open", "investigating", "resolved"];
  if (!status || !allowed.includes(status)) {
    res.status(400).json({ error: `status must be one of: ${allowed.join(", ")}` });
    return;
  }
  try {
    await updateSystemEventStatus(req.params.id, status);
    res.json({ success: true, id: req.params.id, status });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update event status" });
  }
});

// system_risk_clusters
// GET   /system/risk-clusters           — list clusters (filters: status, risk_level, cluster_type)
// GET   /system/risk-clusters/:id       — single cluster detail
// POST  /system/risk-clusters/detect    — run detection scan immediately
// PATCH /system/risk-clusters/:id/resolve — resolve a cluster

app.get("/system/risk-clusters", async (req, res) => {
  const { status, risk_level, cluster_type, limit: rawLimit } =
    req.query as Record<string, string | undefined>;
  try {
    const clusters = await getRiskClusters({
      status,
      risk_level,
      cluster_type,
      limit: rawLimit ? Math.min(200, parseInt(rawLimit)) : 50,
    });
    res.json({ success: true, count: clusters.length, clusters });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch risk clusters" });
  }
});

app.get("/system/risk-clusters/:id", async (req, res) => {
  try {
    const cluster = await getRiskCluster(req.params.id);
    if (!cluster) {
      res.status(404).json({ error: "Risk cluster not found" });
      return;
    }
    res.json({ success: true, cluster });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch risk cluster" });
  }
});

app.post("/system/risk-clusters/detect", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system")) {
    res.status(403).json({ error: "Missing permission: manage_system" });
    return;
  }
  try {
    const detected = await detectRiskClusters();
    res.json({ success: true, clustersDetected: detected });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Detection scan failed" });
  }
});

app.patch("/system/risk-clusters/:id/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system")) {
    res.status(403).json({ error: "Missing permission: manage_system" });
    return;
  }
  const { note } = req.body as { note?: string };
  if (!req.userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    await resolveRiskCluster(req.params.id, req.userId, note);
    res.json({ success: true, id: req.params.id, resolvedBy: req.userId });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to resolve cluster" });
  }
});

// Full intelligence pipeline
// POST /system/intelligence/run — compute metrics + run detection in one call

app.post("/system/intelligence/run", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system")) {
    res.status(403).json({ error: "Missing permission: manage_system" });
    return;
  }
  try {
    const result = await runSystemIntelligence();
    res.json(result);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Intelligence scan failed" });
  }
});

// ── Layer 21: Maintenance Mode System ────────────────────────────────────────
// All endpoints admin-guarded via the app.use block above.
//
// system_state  → GET /maintenance/status, POST /maintenance/transition
// state_history → GET /maintenance/history
// state_events  → GET /maintenance/events, POST /maintenance/events

// GET /maintenance/status — current state + 10 most recent events
app.get("/maintenance/status", async (_req, res) => {
  try {
    const status = await getSystemStatus();
    res.json({ success: true, ...status });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch system status" });
  }
});

// GET /maintenance/state — current state only (lightweight check)
app.get("/maintenance/state", async (_req, res) => {
  try {
    const state = await getCurrentState();
    res.json({
      success:       true,
      current_state: state?.current_state ?? "NORMAL",
      reason:        state?.reason        ?? null,
      changed_by:    state?.changed_by    ?? null,
      since:         state?.updated_at    ?? state?.created_at ?? null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch state" });
  }
});

// POST /maintenance/transition — change system state
// Body: { to, reason?, metadata? }
app.post("/maintenance/transition", async (req, res) => {
  // The single most consequential action in the admin surface — declaring a
  // platform-wide MAINTENANCE/DEGRADED/EMERGENCY state affects every real
  // money-movement route (see middleware/maintenanceGate.ts). Deliberately
  // not seeded onto any non-superadmin role by default — see the migration
  // comment for manage_system_state.
  if (!hasPermission(req.adminRole, "manage_system_state")) {
    res.status(403).json({ error: "Missing permission: manage_system_state" });
    return;
  }
  const { to, reason, metadata } = req.body as {
    to:        string;
    reason?:   string;
    metadata?: Record<string, unknown>;
  };

  if (!to) {
    res.status(400).json({ error: "to (target state) is required" });
    return;
  }

  if (!VALID_STATES.includes(to as typeof VALID_STATES[number])) {
    res.status(400).json({
      error:        `Invalid state: "${to}"`,
      validStates:  [...VALID_STATES],
    });
    return;
  }

  if (!req.userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const result = await transitionState({
      to:        to as typeof VALID_STATES[number],
      changedBy: req.userId,
      reason,
      metadata,
    });
    res.json({ success: true, from: result.from, to: result.to, changedBy: req.userId });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Transition failed";
    const isInvalid = message.includes("Invalid transition") || message.includes("already in");
    res.status(isInvalid ? 409 : 500).json({ error: message });
  }
});

// GET /maintenance/history — immutable audit trail of all state changes
app.get("/maintenance/history", async (req, res) => {
  const limit = Math.min(200, parseInt(req.query.limit as string) || 50);
  try {
    const history = await getStateHistory(limit);
    res.json({ success: true, count: history.length, history });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch history" });
  }
});

// GET /maintenance/events — state events log
app.get("/maintenance/events", async (req, res) => {
  const { event_type, limit: rawLimit } = req.query as Record<string, string | undefined>;
  try {
    const events = await getStateEvents({
      event_type,
      limit: rawLimit ? Math.min(200, parseInt(rawLimit)) : 50,
    });
    res.json({ success: true, count: events.length, events });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch events" });
  }
});

// POST /maintenance/events — emit a manual state event (announcements, notes)
app.post("/maintenance/events", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system_state")) {
    res.status(403).json({ error: "Missing permission: manage_system_state" });
    return;
  }
  const { event_type, from_state, to_state, message, metadata } = req.body as {
    event_type:   string;
    from_state?:  string;
    to_state?:    string;
    message?:     string;
    metadata?:    Record<string, unknown>;
  };

  if (!event_type) {
    res.status(400).json({ error: "event_type is required" });
    return;
  }

  try {
    await emitStateEvent({
      event_type,
      from_state,
      to_state,
      triggeredBy: req.userId,
      message,
      metadata,
    });
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to emit event" });
  }
});

// GET /maintenance/check — used by other services to check if system is in maintenance
// Returns minimal payload so internal callers can gate financial operations
app.get("/maintenance/check", async (_req, res) => {
  try {
    const inMaintenance = await isMaintenanceMode();
    const state         = await getCurrentState();
    res.json({
      success:       true,
      inMaintenance,
      current_state: state?.current_state ?? "NORMAL",
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to check maintenance status" });
  }
});

// ── Financial Identity endpoints ──────────────────────────────────────────────
//
// User routes (auth only — users read their own identity):
//   GET /financial-identity/me             — current identity
//   GET /financial-identity/me/history     — immutable history of class changes
//   GET /financial-identity/me/evidence    — explainability records
//   GET /financial-identity/me/traits      — named dimensions
//   GET /financial-identity/me/snapshots   — daily point-in-time snapshots
//
// Admin routes (admin guard applied inline):
//   POST /financial-identity/run           — compute for all users (batch)
//   POST /financial-identity/:userId/compute — compute for one user

app.get("/financial-identity/me", authMiddleware, async (req, res) => {
  try {
    const identity = await getFinancialIdentity(req.userId);
    if (!identity) {
      res.status(404).json({ error: "No financial identity computed yet" });
      return;
    }
    res.json({ success: true, identity });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch identity" });
  }
});

app.get("/financial-identity/me/history", authMiddleware, async (req, res) => {
  const limit = Math.min(100, parseInt(req.query.limit as string) || 20);
  try {
    const history = await getFinancialIdentityHistory(req.userId, limit);
    res.json({ success: true, count: history.length, history });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch identity history" });
  }
});

app.get("/financial-identity/me/evidence", authMiddleware, async (req, res) => {
  const limit = Math.min(200, parseInt(req.query.limit as string) || 50);
  try {
    const evidence = await getFinancialIdentityEvidence(req.userId, limit);
    res.json({ success: true, count: evidence.length, evidence });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch identity evidence" });
  }
});

app.get("/financial-identity/me/traits", authMiddleware, async (req, res) => {
  try {
    const traits = await getFinancialIdentityTraits(req.userId);
    res.json({ success: true, count: traits.length, traits });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch identity traits" });
  }
});

app.get("/financial-identity/me/snapshots", authMiddleware, async (req, res) => {
  const limit = Math.min(365, parseInt(req.query.limit as string) || 90);
  try {
    const snapshots = await getFinancialIdentitySnapshots(req.userId, limit);
    res.json({ success: true, count: snapshots.length, snapshots });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch identity snapshots" });
  }
});

// Admin — compute all users
app.post("/financial-identity/run", authMiddleware, requireAdmin, adminLimiter, requireManageSystem, async (_req, res) => {
  try {
    const result = await computeAllFinancialIdentities("admin_triggered");
    res.json({ success: result.success, processed: result.processed, failed: result.failed, errors: result.errors });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Financial identity batch run failed" });
  }
});

// Admin — compute one user
app.post("/financial-identity/:userId/compute", authMiddleware, requireAdmin, adminLimiter, requireManageSystem, async (req, res) => {
  try {
    const result = await computeFinancialIdentity(String(req.params.userId), "admin_triggered");
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Financial identity computation failed" });
  }
});

// Routes
// PIN and phone-change routes are authenticated and have their own per-account lockout / allowances; they are mounted ahead of /auth, but note the blanket per-IP
// authLimiter (app.use("/auth", authLimiter)) is registered earlier and still applies to them unless exempted there.
app.use("/auth/pin", authPinRoutes);
app.use("/auth/device-replacement", deviceReplacementRoutes);   // G1 Option B and B2: both switches in lib/deviceReplacementPolicy.ts are OFF, so every route answers "unavailable" until a separately approved edit
app.use("/auth/phone-change", phoneChangeRoutes);
app.use("/auth/tx-pin", transactionPinRoutes);          // Transaction PIN (separate from the Login PIN)
app.use("/auth/tx-auth", transactionAuthRoutes);        // authorising one payment
app.use("/auth/lost-number", lostNumberRoutes);      // unauthenticated by design (the customer cannot sign in); stays under the blanket per-IP authLimiter and has its own allowances
app.use("/auth", authRoutes);
app.use("/wallet", walletRoutes);
app.use("/groups", groupCycleStatusRoutes);   // GET /groups/:groupId/my-cycle-status (read-only); auth is on the route itself
app.use("/groups", groupRoutes);
app.use("/utilities", utilitiesRoutes);
app.use("/product-analytics", productAnalyticsRoutes);
// Developer Edition tools. Mounted ONLY in a correctly isolated Developer Edition that has switched them
// on (environmentIsolation.ts); in every other environment the route does not exist. Required lazily so
// the simulation code is not even loaded elsewhere.
if (developerToolsAllowed()) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  app.use("/dev", authMiddleware, requireAdmin, adminLimiter, require("./routes/devEdition").default);
  logger.warn("DEVELOPER TOOLS ARE ON: /dev can create test users and simulated money. This must never be seen in production.");
}
app.use("/admin-mfa", authLimiter, adminMfaRoutes);
app.use("/admin/ops", adminOpsRoutes);
app.use("/admin/monitoring", adminMonitoringRoutes);   // system health, severity alerts, incidents, thresholds (read: any admin; change: manage_system + audit first)
app.use("/admin/staff", adminStaffRoutes);            // staff administration: invitations, roles, revocation (manage_admins; atomic and audited)
app.use("/admin/staff-identity", adminStaffIdentityPilotRoutes);   // Stage 3.2a PILOT: database-derived administrator identity (forwards the signed-in admin's own token; no service-role client)
app.use("/staff-activation", authLimiter, staffActivationRoutes);   // an invitee redeems a one-time invitation while signed in as themselves (NOT public registration)
app.use("/admin/audit-ops", adminAuditOpsRoutes);   // audit health + payment attempts without outcomes (narrow permissions; every change audited)
app.use("/admin/provider-reconciliation", adminProviderReconciliationRoutes);   // provider statement ingestion + matching queue (manage_finance_inputs to write; every write audited, mock evidence only until the provider is live)
app.use("/admin/money-integrity", adminMoneyIntegrityRoutes);   // read-only money-integrity report and one-call transaction lifecycle (view_money_integrity or view_financial_trace)
app.use("/admin/operating-funds", adminOperatingFundsRoutes);   // operating-account policy view, ledger-derived statement, dual-approval funding (explicit permissions only; the database enforces every rule)
app.use("/admin/retention", adminRetentionRoutes);    // retention policies, legal holds, two-person erasure (narrow permissions; every step audited; ledger/evidence never erased)
app.use("/admin/trace", adminTraceRoutes);           // read-only financial evidence for investigators (narrow permission view_financial_trace; every read is audited)
app.use("/admin/review", adminRecoveryRoutes);        // account-recovery and BVN/NIN conflict review (narrow permissions; see routes/adminRecovery.ts)
app.use("/admin", adminRoutes);
// Support routes: all require user auth; admin sub-routes apply requireAdmin inline
app.use("/support", authMiddleware, supportRoutes);
// Offline-logout push-token release: public by design (the app has no session by
// then); authenticated by proof of possession of the token — see notifications.ts.
app.use("/notifications/push-token/release", pushTokenReleaseRouter);
app.use("/notifications", authMiddleware, notificationRoutes);
// B2-04: consent withdrawal, prepared and INERT unless explicitly configured (BLOCKED — COUNSEL). See routes/consentRights.ts.
app.use("/consent", authMiddleware, consentRightsRoutes);
app.use("/referrals", referralRoutes);
// Provider webhooks — authenticated by request signature (see webhooks.ts),
// never by user JWT. The caller is the payment provider, not a CHiUBA user.
app.use("/webhooks", webhookRoutes);
// Supabase Auth "Send SMS" hook (OTP delivery through Termii) — authenticated by Standard Webhooks signature, never by user JWT.
app.use("/hooks", supabaseHookRoutes);

// ── Layer 19: Global error handler (must be last middleware registered) ────────
app.use(globalErrorHandler);

// ── Layer 19: Server startup ───────────────────────────────────────────────────
// Founder decision 2026-12-01: in LIVE KYC mode, prove the durable history is usable at startup; refuse to keep running if it is not (per-call gating also refuses every provider call regardless).
if (process.env.VFD_MOCK_MODE === "false") {
  void import("./lib/kyc/providerCall").then(async ({ liveHistoryProblem }) => {
    const { resolveProviderCallStore } = await import("./lib/kyc/providerCallStoreDb");
    const problem = await liveHistoryProblem("live", resolveProviderCallStore(), false);
    if (problem) { console.error("[KYC] ❌ Live provider mode refused: " + problem + ". Fix the configuration or the kyc_provider_interactions table and restart."); process.exit(1); }
  }).catch((err: unknown) => {            // a start-up proof that cannot be run is a refusal: record it and drain through the one shutdown path (lib/lifecycle.ts), never a bare exit
    console.error("[KYC] ❌ Live provider mode refused: the durable history could not be checked: " + (err instanceof Error ? err.message : String(err)));
    return lifecycle.beginShutdown("unhandled_rejection", 1, err);
  });
}
const server = app.listen(PORT, () => {
  logger.info("CHiUBA backend started", {
    port:    PORT,
    env:     process.env.NODE_ENV,
    paymentProvider: paymentProvider.name,
    paymentMode:     paymentProvider.isMockMode() ? "mock" : "live",
    pid:     process.pid,
  });

  // Production must refuse test-origin accounts and instructions: the database policy is default-deny; a production process that finds it OPEN stops (docs/evidence/money_movement_closure/test_origin_marker_design_2026-11-12.md).
  assertTestOriginClosedInProduction().catch(err => { logger.error((err as Error).message); process.exit(1); });

  ensureTreasuryAccounts().catch(err =>
    logger.error("Treasury bootstrap failed", { message: (err as Error).message })
  );
  // SCHEDULER_ENABLED=false runs this process as API only (no cron jobs): for a
  // second API instance, local UI verification, or while jobs are being investigated.
  // Unset or any other value keeps the previous behaviour (jobs run).
  if (process.env.SCHEDULER_ENABLED === "false") logger.warn("Scheduler disabled by SCHEDULER_ENABLED=false: no cron jobs will run in this process");
  else startScheduler();
  recordStartup();
  // Operations monitoring (read-only signals; MONITORING_DISABLED=true switches it off). A failure inside it never affects requests.
  if (process.env.MONITORING_DISABLED !== "true") {
    try { startMonitoring({ db: supabase as never, dbCheck: () => supabase.from("profiles").select("user_id").limit(1), collector: () => ({ schedulerEnabled: process.env.SCHEDULER_ENABLED !== "false", providerMode: paymentProvider.isMockMode() ? "mock" : "live" }) }); }
    catch (err) { logger.error("Monitoring could not start", { message: (err as Error).message }); }
  }
});

configureServerTimeouts(server); // keep-alive longer than a load balancer's idle timeout (avoids sporadic 502s)

// ── Layer 19: process signals and crash handlers ───────────────────────────────
// Registered once, here; every path (SIGTERM, SIGINT, unhandled rejection, uncaught exception) is handled by lib/lifecycle.ts.
lifecycle.install(process);

// Live SMS with the SHARED ledger: before serving, prove the ledger functions exist and may be executed (one no-effect call, see probeSharedLedger). A missing function or refused permission is a configuration error and the service refuses
// to run live SMS; a database that merely does not answer in time is only logged (the hook fails closed per request). Never runs in mock mode, so staging with mocks ON touches no ledger.
if (process.env.SMS_MOCK_MODE === "false" && process.env.HOOK_LEDGER === "postgres") {
  void import("./lib/smsHookLedger").then(async ({ probeSharedLedger }) => {
    const p = await probeSharedLedger();
    if (p.ok) { console.log("[SMS_HOOK] shared ledger functions are present"); return; }
    console.error("[SMS_HOOK] ❌ shared ledger check failed (" + p.reason + "): " + p.hint + ". Live SMS " + (p.fatal ? "will not run: stopping." : "stays fail-closed until the database answers."));
    if (p.fatal) process.exit(1);
  }).catch((err: unknown) => { console.error("[SMS_HOOK] shared ledger check could not run: " + (err instanceof Error ? err.message : String(err))); });
}

export default app;
