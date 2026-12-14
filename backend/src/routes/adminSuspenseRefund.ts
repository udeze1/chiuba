import { Router } from "express";
import { hasPermission } from "../lib/security";

// R-01 (Day 106): the ENABLED path of the corrected suspense refund (lib/suspenseRefund.ts), kept OUT of routes/admin.ts on purpose. routes/admin.ts still holds the founder's PAUSED handler for
// POST /admin/suspense/:transactionId/refund, byte for byte (pinned by tests/security/suspense-refund-paused.isolated.test.ts). This router is mounted in admin.ts BEFORE that handler and does
// NOTHING unless SUSPENSE_EXTERNAL_REFUND_ENABLED === "true": with the gate off it calls next(), so the request falls through to the paused handler and answers 503 exactly as before. With the gate on it
// handles the refund itself. A body flag { statusCheck: true } asks the provider about an AMBIGUOUS refund (never sends money). This is a deliberate, disclosed alternate route; its own pin is
// tests/security/suspense-refund-gate.isolated.test.ts. Enabling it needs the provider conditions in R01_SUSPENSE_REFUND_CORRECTION_AND_TEST_REPORT.md section 7 (BLOCKED — PRODUCTION API REQUIRED / W4).
const router = Router();

router.post("/:transactionId/refund", async (req, res, next) => {
  if (process.env.SUSPENSE_EXTERNAL_REFUND_ENABLED !== "true") { next(); return; }     // gate OFF: fall through to the paused handler, nothing else happens
  if (!hasPermission(req.adminRole, "reverse_transactions")) { res.status(403).json({ error: "Missing permission: reverse_transactions" }); return; }
  const { handleSuspenseRefund, handleSuspenseRefundStatusCheck } = await import("../lib/suspenseRefundRoute");
  if ((req.body as { statusCheck?: unknown } | undefined)?.statusCheck === true) { await handleSuspenseRefundStatusCheck(req, res); return; }
  await handleSuspenseRefund(req, res);
});

export default router;
