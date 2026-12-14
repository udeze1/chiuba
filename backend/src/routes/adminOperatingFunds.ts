import { Router } from "express";
import type { Response } from "express";
import { validate as isUuid } from "uuid";
import { supabase } from "../lib/supabase";
import { recordAudit, AuditUnavailableError } from "../lib/audit";
import { getChiubaOperatingAccount } from "../lib/platformAccounts";
import { recordLiquidityEvent } from "../lib/treasury";
import { getOperatingSpendContext, describeDiscretionary } from "../lib/operatingPolicy";
import { rpcAsCaller } from "../lib/userScopedClient";
import { holdsExplicit, FUNDING_FOUNDER_KEY, FUNDING_CONTROLLER_KEY, FUNDING_MANAGE_KEY } from "../lib/operatingFundsRbac";

// Operating-account administration (D-MF-29 rules 2, 4, 6, 7). Mounted at /admin/operating-funds behind the admin guard (valid JWT, active staff row, second factor).
// IDENTITY: the acting person is never passed to the database. Each action forwards the caller's own verified session token (lib/userScopedClient.ts) and the database reads the subject and MFA level from it; the
// funding functions are not executable by the service role, so a caller holding only the service key cannot name an approver. The DATABASE enforces the rules (two different explicit approvers, bank reference once, idempotent atomic posting, immutable evidence); this route authenticates the person, passes their identity and reports outcomes.
// Authority is by EXPLICIT permission only: the owner wildcard does not qualify, and no service-key or engineering shortcut exists here. Until the Finance & Operations Controller role is held by a real person,
// the controller approval cannot be given and funding cannot complete: that is intended.
const router = Router();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (fn: string, args: Record<string, unknown>) => (supabase as any).rpc(fn, args);
type Role = Parameters<typeof holdsExplicit>[0];
/** The route pre-check for propose / post / cancel. The database is the authority and applies the governance mode; this must not be STRICTER than it (in sole-founder mode the database wants the founder permission). */
const canOperate = (role: Role) => holdsExplicit(role, FUNDING_MANAGE_KEY) || holdsExplicit(role, FUNDING_FOUNDER_KEY);
const canRead = (role: Role) => holdsExplicit(role, FUNDING_MANAGE_KEY) || holdsExplicit(role, FUNDING_FOUNDER_KEY) || holdsExplicit(role, FUNDING_CONTROLLER_KEY) || holdsExplicit(role, "view_money_integrity") || holdsExplicit(role, "view_financial_trace") || role?.permissions["*"] === true;   // Day 29: strict Boolean. Deliberately "*" only (not the "all" alias), exactly as before, so no read authority is added.
const deny = (res: Response, key: string) => res.status(403).json({ error: `Missing explicit permission: ${key}`, code: "PERMISSION_REQUIRED" });
const MISSING = /PGRST202|42883|Could not find the function|does not exist/i;

/** Map a database refusal to a plain-language HTTP answer. The database messages are written for this and contain no secrets. */
async function fail(res: Response, err: { message?: string; code?: string } | null | undefined, fallback: string, audit?: { action: string; entityId?: string }) {
  const text = err?.message ?? "";
  const code = err?.code ?? "";
  // A refusal is evidence too. The database cannot keep it (its own exception rolls the row back), so the route records it.
  if (audit && code === "42501") await recordAudit({ action: audit.action, outcome: "rejected", entityType: "operating_funding_request", entityId: audit.entityId, reason: text.slice(0, 300) }).catch(() => false);
  if (MISSING.test(`${code} ${text}`)) { res.status(501).json({ error: "Operating-account controls are not installed in this database.", code: "NOT_INSTALLED" }); return; }
  if (code === "42501") { res.status(403).json({ error: text, code: "REFUSED" }); return; }
  if (code === "02000") { res.status(404).json({ error: text, code: "NOT_FOUND" }); return; }
  if (code === "23505") { res.status(409).json({ error: /bank_reference_once/.test(text) ? "That bank reference is already used by another funding request." : text, code: "DUPLICATE" }); return; }
  if (code === "22023" || code === "23514") { res.status(400).json({ error: text, code: "INVALID" }); return; }
  console.error("[OPERATING FUNDS]", fallback, text);
  res.status(500).json({ error: fallback });
}

/** The policy, the live numbers and the plain-language reason optional spending is or is not possible right now. Read only. */
router.get("/policy", async (req, res) => {
  if (!canRead(req.adminRole)) { deny(res, "view_money_integrity"); return; }
  try {
    const ctx = await getOperatingSpendContext();
    res.json({ success: true, installed: !!ctx, context: ctx, discretionary: describeDiscretionary(ctx),
      setBy: "The floor and the monthly budget are founder decisions and cannot be set from this route. The floor is not configured and the budget is 0 until the founder approves values." });
  } catch { res.status(500).json({ error: "Could not read the operating policy" }); }
});

/** The operating statement, derived from the ledger. Test-origin postings are excluded when the marker is installed. */
router.get("/statement", async (req, res) => {
  if (!canRead(req.adminRole)) { deny(res, "view_money_integrity"); return; }
  try {
    const op = await getChiubaOperatingAccount();
    if (!op) { res.status(404).json({ error: "No operating account" }); return; }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const { data, error } = await supabase.from("ledger_entries").select("id, transaction_id, entry_type, amount, balance_before, balance_after, description, reference_type, created_at").eq("account_id", op.id).order("created_at", { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as { transaction_id: string }[];
    const ids = [...new Set(rows.map((e) => e.transaction_id))];
    type Tx = { id: string; transaction_type: string; reference: string; is_test_origin?: boolean };
    let tx: Record<string, Tx> = {};
    if (ids.length) {
      const withMarker = await supabase.from("transactions").select("id, transaction_type, reference, is_test_origin").in("id", ids);
      const r = withMarker.error ? await supabase.from("transactions").select("id, transaction_type, reference").in("id", ids) : withMarker;   // an older database has no marker column
      tx = Object.fromEntries(((r.data ?? []) as Tx[]).map((t) => [t.id, t]));
    }
    const includeTest = req.query.includeTestOrigin === "true";
    const entries = rows.map((e) => ({ ...e, transaction_type: tx[e.transaction_id]?.transaction_type ?? null, reference: tx[e.transaction_id]?.reference ?? null, is_test_origin: tx[e.transaction_id]?.is_test_origin === true }))
      .filter((e) => includeTest || !e.is_test_origin);
    res.json({ success: true, accountId: op.id, derivedFrom: "ledger_entries", testOriginExcluded: !includeTest, entries });
  } catch (err) { console.error("[OPERATING FUNDS] statement failed:", err instanceof Error ? err.message : err); res.status(500).json({ error: "Could not build the operating statement" }); }
});

router.get("/requests", async (req, res) => {
  if (!canRead(req.adminRole)) { deny(res, "view_money_integrity"); return; }
  const { data, error } = await rpc("list_operating_funding_requests", { p_limit: 100 });
  if (error) { await fail(res, error, "Could not list funding requests"); return; }
  res.json({ success: true, requests: data ?? [] });
});

/** Propose funding. Needs manage_operating_funds (explicit) and an Idempotency-Key. Nothing moves until two different approvers approve and it is posted. */
router.post("/requests", async (req, res) => {
  if (!canOperate(req.adminRole)) { deny(res, FUNDING_MANAGE_KEY); return; }
  const b = (req.body ?? {}) as { amount?: unknown; bankReference?: unknown; reason?: unknown };
  const key = String(req.header("Idempotency-Key") ?? "").trim();
  if (!key) { res.status(400).json({ error: "An Idempotency-Key header is required", code: "IDEMPOTENCY_KEY_REQUIRED" }); return; }
  const amount = Number(b.amount);
  if (!Number.isInteger(amount) || amount <= 0) { res.status(400).json({ error: "amount must be a whole number of naira greater than zero" }); return; }
  if (typeof b.bankReference !== "string" || b.bankReference.trim().length < 6) { res.status(400).json({ error: "bankReference (the bank's own reference for the transfer in) is required" }); return; }
  if (typeof b.reason !== "string" || b.reason.trim().length < 10) { res.status(400).json({ error: "reason must say why (at least 10 characters)" }); return; }
  try {
    const { data, error } = await rpcAsCaller(req, "propose_operating_funding", { p_amount: amount, p_bank_reference: b.bankReference, p_reason: b.reason, p_idempotency_key: key });
    if (error) { await fail(res, error, "Could not record the funding request"); return; }
    res.status(201).json({ success: true, requestId: data, status: "pending", note: "Nothing has moved. It needs the founder approval and a different person's controller approval, then posting." });
  } catch { res.status(500).json({ error: "Could not record the funding request" }); }
});

/** Approve in ONE slot. The slot decides which explicit permission is needed; the database refuses the same person twice and a proposer as controller. */
router.post("/requests/:id/approve", async (req, res) => {
  const slot = String((req.body ?? {}).slot ?? "");
  if (slot !== "founder" && slot !== "controller") { res.status(400).json({ error: "slot must be founder or controller" }); return; }
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const need = slot === "founder" ? FUNDING_FOUNDER_KEY : FUNDING_CONTROLLER_KEY;
  if (!holdsExplicit(req.adminRole, need)) {
    await recordAudit({ action: "operating_funding_approval_refused", outcome: "rejected", entityType: "operating_funding_request", entityId: req.params.id, reason: `missing explicit ${need}` }).catch(() => false);
    deny(res, need); return;
  }
  try {
    const { data, error } = await rpcAsCaller(req, "approve_operating_funding", { p_request_id: req.params.id, p_slot: slot, p_reason: typeof (req.body ?? {}).reason === "string" ? (req.body ?? {}).reason : null });
    if (error) { await fail(res, error, "Could not record the approval", { action: "operating_funding_approval_refused", entityId: req.params.id }); return; }
    res.json({ success: true, status: data });
  } catch { res.status(500).json({ error: "Could not record the approval" }); }
});

router.post("/requests/:id/reject", async (req, res) => {
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!holdsExplicit(req.adminRole, FUNDING_FOUNDER_KEY) && !holdsExplicit(req.adminRole, FUNDING_CONTROLLER_KEY)) { deny(res, FUNDING_CONTROLLER_KEY); return; }
  const { data, error } = await rpcAsCaller(req, "reject_operating_funding", { p_request_id: req.params.id, p_reason: String((req.body ?? {}).reason ?? "") });
  if (error) { await fail(res, error, "Could not reject the request", { action: "operating_funding_reject_refused", entityId: req.params.id }); return; }
  res.json({ success: true, status: data });
});

router.post("/requests/:id/cancel", async (req, res) => {
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!canOperate(req.adminRole)) { deny(res, FUNDING_MANAGE_KEY); return; }
  const { data, error } = await rpcAsCaller(req, "cancel_operating_funding", { p_request_id: req.params.id });
  if (error) { await fail(res, error, "Could not cancel the request", { action: "operating_funding_cancel_refused", entityId: req.params.id }); return; }
  res.json({ success: true, status: data });
});

/** Post an approved request: atomic and idempotent in the database (a repeat returns the same transaction). The cash-in is mirrored best-effort; a missing mirror entry is detected by reconciliation, never hidden. */
router.post("/requests/:id/post", async (req, res) => {
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!canOperate(req.adminRole)) { deny(res, FUNDING_MANAGE_KEY); return; }
  try {
    const { data, error } = await rpcAsCaller(req, "post_operating_funding", { p_request_id: req.params.id, p_reason: typeof (req.body ?? {}).reason === "string" ? (req.body ?? {}).reason : null });
    if (error) { await fail(res, error, "Could not post the funding", { action: "operating_funding_post_refused", entityId: req.params.id }); return; }
    const out = data as { transactionId: string; amount?: number; alreadyPosted?: boolean };
    let mirrored = false;
    if (!out.alreadyPosted && out.amount) {
      try { await recordLiquidityEvent({ eventType: "deposit_received", amount: out.amount, referenceId: out.transactionId, referenceType: "operating_funding" }); mirrored = true; }
      catch (e) { console.error("[OPERATING FUNDS] mirror entry failed (reconciliation will flag it):", e instanceof Error ? e.message : e); }
    }
    res.json({ success: true, ...out, mirrored });
  } catch (err) { if (err instanceof AuditUnavailableError) { res.status(503).json({ error: "The evidence log is unavailable.", code: "AUDIT_UNAVAILABLE" }); return; } res.status(500).json({ error: "Could not post the funding" }); }
});

export default router;
