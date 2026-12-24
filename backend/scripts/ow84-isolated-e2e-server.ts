// OW-84 controlled end-to-end test: ISOLATED API PROCESS. Gate C of docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day63_ow84_e2e_preparation/OW84_E2E_REFUND_TEST_PLAN.md.
//
// WHY THIS EXISTS: starting the full backend (src/index.ts) runs treasury bootstrap (ensureTreasuryAccounts inserts rows), writes a backend_started system event and, unless SCHEDULER_ENABLED=false,
// registers every scheduled job. SCHEDULER_ENABLED=false does NOT stop the first two. This process mounts only the REAL routers the test needs, with the SAME middleware wiring as index.ts, and
// imports nothing from index.ts, the scheduler, crash reporting or any startup hook (proved by tests/support/ow84-support-only-process.isolated.test.ts, which reads this file's import closure).
//
// What it mounts (same order and middleware as index.ts): /auth/pin, /auth/tx-pin, /auth/tx-auth, /auth (onboarding, identity, liveness, PIN, device binding), /wallet, /utilities, /admin-mfa, /admin
// (behind installAdminGuards: JWT + active administrator + role + second factor), /support. Nothing else: no webhooks, groups, notifications, referrals, scheduler or developer tools.
//
// It REFUSES TO START unless every one of these holds (it never weakens a control to make the test pass):
//   - OW84_E2E_APPROVED=gate-c  (an explicit, per-run flag; without it nothing starts)
//   - NODE_ENV is not production; APP_ENV=development; OTP_MOCK_MODE=true; VFD_MOCK_MODE is not "false" (mock providers only, no SMS, no real money)
//   - ADMIN_REQUIRE_MFA=true  (administrator routes keep their second factor)
//   - SUPABASE_URL belongs to the project in OW84_EXPECTED_PROJECT_REF (default pjvspgmciblnmmulkena, Chiuba-dev)
//   - it binds to 127.0.0.1 only
// It never changes test_origin_policy, roles, MFA settings or any record by itself; every write is made by an approved request to a real route.
import "dotenv/config";
import "../src/lib/bootEnvironment";
import { validateEnv } from "../src/lib/env";
import { enforceEnvironmentIsolation } from "../src/lib/environmentIsolation";

export function refuseUnlessSafe(env: NodeJS.ProcessEnv): string[] {
  const problems: string[] = [];
  if (env.OW84_E2E_APPROVED !== "gate-c") problems.push("OW84_E2E_APPROVED=gate-c is not set (this process only starts for an approved run)");
  if (env.NODE_ENV === "production") problems.push("NODE_ENV is production");
  if (env.APP_ENV !== "development") problems.push("APP_ENV must be development");
  if (env.OTP_MOCK_MODE !== "true") problems.push("OTP_MOCK_MODE must be true (no real SMS)");
  if (env.VFD_MOCK_MODE === "false") problems.push("VFD_MOCK_MODE must not be false (no real provider)");
  if (env.ADMIN_REQUIRE_MFA !== "true") problems.push("ADMIN_REQUIRE_MFA must be true (administrator second factor stays enforced)");
  const ref = env.OW84_EXPECTED_PROJECT_REF ?? "pjvspgmciblnmmulkena";
  if (!(env.SUPABASE_URL ?? "").includes(`//${ref}.`)) problems.push(`SUPABASE_URL is not the expected project (${ref})`);
  return problems;
}

const problems = refuseUnlessSafe(process.env);
if (problems.length) {
  console.error("[OW84-E2E] REFUSING TO START:\n - " + problems.join("\n - "));
  process.exit(1);
}

validateEnv();
enforceEnvironmentIsolation();

// (Static imports below may be evaluated before the refusal depending on the module system; that only creates clients and routers. The refusal above always runs before listen(), so nothing is served.)
/* eslint-disable @typescript-eslint/no-var-requires */
import express from "express";
import { installGlobalJsonParser } from "../src/lib/bodyParsers";
import { authMiddleware } from "../src/middleware/auth";
import { generalLimiter, authLimiter } from "../src/middleware/rateLimiter";
import { requestId } from "../src/middleware/requestLogger";
import { requestContextMiddleware } from "../src/lib/requestContext";
import { globalErrorHandler } from "../src/middleware/errorHandler";
import { installAdminGuards } from "../src/middleware/adminGuard";
import authRoutes from "../src/routes/auth";
import authPinRoutes from "../src/routes/authPin";
import transactionPinRoutes from "../src/routes/transactionPin";
import transactionAuthRoutes from "../src/routes/transactionAuth";
import walletRoutes from "../src/routes/wallet";
import utilitiesRoutes from "../src/routes/utilities";
import adminMfaRoutes from "../src/routes/adminMfa";
import adminRoutes from "../src/routes/admin";
import supportRoutes from "../src/routes/support";

export function buildOw84App(): express.Express {
  const app = express();
  app.use(requestId);
  app.use(requestContextMiddleware);
  installGlobalJsonParser(app);
  app.use(generalLimiter);
  const PER_ACCOUNT_LIMITED = (p: string) => p.startsWith("/pin/") || p.startsWith("/tx-pin/") || p.startsWith("/tx-auth/") || p.startsWith("/phone-change/") || p === "/onboarding-status";
  app.use("/auth", (req, res, next) => (PER_ACCOUNT_LIMITED(req.path) ? next() : authLimiter(req, res, next)));
  installAdminGuards(app);
  app.get("/health", (_req, res) => { res.json({ status: "ok", process: "ow84-isolated-e2e", startupWrites: "none" }); });
  app.use("/auth/pin", authPinRoutes);
  app.use("/auth/tx-pin", transactionPinRoutes);
  app.use("/auth/tx-auth", transactionAuthRoutes);
  app.use("/auth", authRoutes);
  app.use("/wallet", walletRoutes);
  app.use("/utilities", utilitiesRoutes);
  app.use("/admin-mfa", authLimiter, adminMfaRoutes);
  app.use("/admin", adminRoutes);
  app.use("/support", authMiddleware, supportRoutes);
  app.use(globalErrorHandler);
  return app;
}

const port = Number(process.env.OW84_PORT ?? 3099);
buildOw84App().listen(port, "127.0.0.1", () => {
  console.log(`[OW84-E2E] isolated process listening on 127.0.0.1:${port} (mock providers, MFA enforced, no scheduler, no treasury bootstrap, no startup event)`);
});
