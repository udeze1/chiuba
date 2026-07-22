import type { Request, Response, NextFunction, RequestHandler } from "express";
import { isMaintenanceMode, getCurrentState } from "../lib/maintenanceMode";

// ── Layer 21 — Maintenance Mode enforcement ──────────────────────────────────
//
// isMaintenanceMode() has existed since maintenanceMode.ts was first built,
// with a doc comment stating exactly this purpose ("used by middleware to
// block financial operations when the system is not in NORMAL state") — but
// nothing ever called it outside the admin-only GET /maintenance/check route.
// Found live during the Layer 21 review: system_state had never successfully
// transitioned even once (a separate casing bug, fixed in maintenanceMode.ts
// itself), so this had never been exercisable either way.
//
// Applied only to real money-movement routes (deposit/withdraw/transfer,
// contribute/payout, airtime/data/bill) — not blanket-applied to a router,
// so read routes (balance, history) keep working during a declared incident.
// Admin routes are never gated by this at all (an admin must be able to
// manage an emergency while the platform is in one).

export const blockDuringMaintenance: RequestHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const blocked = await isMaintenanceMode();
  if (!blocked) {
    next();
    return;
  }

  const state = await getCurrentState();
  res.status(503).json({
    error:         "This operation is temporarily unavailable.",
    code:          "SYSTEM_UNAVAILABLE",
    current_state: state?.current_state ?? "MAINTENANCE",
    reason:        state?.reason ?? null,
  });
};
