import { Router } from "express";
import { withdrawConsent } from "../lib/compliance";

// B2-04: consent WITHDRAWAL, PREPARED AND INERT. BLOCKED — COUNSEL: which consents are withdrawable, and what continues under another lawful basis (legal obligation, AML record keeping, sanctions screening), is a legal
// determination that is NOT made here. This route therefore refuses unless BOTH switches are set by configuration: CONSENT_WITHDRAWAL_ENABLED=true AND the type is listed in CONSENT_WITHDRAWABLE_TYPES (comma list, default EMPTY).
// It never deletes (withdrawConsent only sets withdrawn_at and audits), never rewrites history, and the library still refuses the consents the code treats as required. Nothing is activated by default.
const router = Router();
const listed = (env: Record<string, string | undefined> = process.env) => (env.CONSENT_WITHDRAWABLE_TYPES ?? "").split(",").map(s => s.trim()).filter(Boolean);

router.post("/withdraw", async (req, res) => {
  if (process.env.CONSENT_WITHDRAWAL_ENABLED !== "true") { res.status(503).json({ error: "This isn't available right now.", code: "CONSENT_WITHDRAWAL_NOT_AVAILABLE" }); return; }
  const type = (req.body as { consentType?: unknown } | undefined)?.consentType;
  if (typeof type !== "string" || !listed().includes(type)) { res.status(422).json({ error: "That choice can't be changed here.", code: "CONSENT_TYPE_NOT_WITHDRAWABLE" }); return; }
  try { await withdrawConsent(req.userId!, type); res.json({ success: true }); }
  catch { res.status(500).json({ error: "We couldn't update that right now. Please try again." }); }
});
export default router;
