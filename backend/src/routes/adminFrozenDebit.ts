import { Router } from "express";
import { supabase } from "../lib/supabase";
import { debitAccount } from "../lib/ledger";
import { holdsFrozenDebitAuthority, requesterFromSession, consumptionPermittedFor, effectiveRequestStatus, FROZEN_DEBIT_KEY } from "../lib/frozenDebitAuthority";

// W7 (Day 82): the frozen-debit authorisation workflow: request, approve, reject, cancel, inspect (with the audit trail) and consume. Mounted by routes/admin.ts at /admin/frozen-debit, behind the administrator guard (valid session, active administrator).
//   * The requester is ALWAYS the authenticated administrator (req.userId); any requester or approver identity in a body is ignored. The approver is the authenticated administrator who approves, and the database re-reads the stored requester.
//   * Every route needs the key authorise_frozen_debit EXPLICITLY (a wildcard role does not satisfy it); the DATABASE then verifies the same thing against the authoritative administrator records, requires at least TWO distinct active holders (else 503: unavailable, fails closed)
//     and refuses requester = approver.
//   * Every state change and its audit row (admin_actions) are ONE database transaction (supabase/proposed/20261126140000_frozen_debit_requests.sql). Expiry and consumption are recorded by an idempotent sync.
//   * CONSUMPTION is OFF until the founder decides what an authorised debit may be used for (A5, clawbacks and court orders): the route moves money only for transaction types listed in FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES (comma separated), which is EMPTY by default.
//     The debit is made through the ordinary ledger function; the ledger guard (amended OW-66, W8) is what consumes the single-use authorisation and refuses everything else.
// No person is granted this key or assigned to the role by any code here.
const router = Router();
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const enabledTransactionTypes = (): string[] => (process.env.FROZEN_DEBIT_ENABLED_TRANSACTION_TYPES ?? "").split(",").map((s) => s.trim()).filter(Boolean);

type DbError = { code?: string; message?: string } | null | undefined;
/** SQLSTATE of the database refusal to an HTTP answer. CG054: unavailable (fewer than two holders); CG055: not a holder; CG056: wrong state; 22023: invalid request; 23505: an active request already exists. */
export function mapDbError(e: DbError): { status: number; body: Record<string, unknown> } {
  const code = e?.code ?? ""; const message = e?.message ?? "refused";
  if (code === "CG054") return { status: 503, body: { error: "Frozen-debit authorisation is unavailable: fewer than two active holders of the authority exist.", code: "unavailable_fewer_than_two_holders" } };
  if (code === "CG055") return { status: 403, body: { error: message, code: "not_a_holder" } };
  if (code === "CG057") return { status: 409, body: { error: "No permitted use is enabled for this purpose: what a frozen-account debit may be used for has not been approved.", code: "purpose_not_permitted" } };
  if (code === "CG056") return { status: 409, body: { error: message, code: "wrong_state" } };
  if (code === "22023") return { status: 422, body: { error: message, code: "invalid_request" } };
  if (code === "23505") return { status: 409, body: { error: "An active request already exists for this transaction and account.", code: "duplicate_active_request" } };
  return { status: 500, body: { error: "The request could not be processed.", code: "database_error", dbCode: code || null } };
}

router.use((req, res, next) => {
  // explicit key check first: a wildcard role, or any role without the key, never reaches the database function
  if (!holdsFrozenDebitAuthority(req.adminRole)) { res.status(403).json({ error: `Missing permission: ${FROZEN_DEBIT_KEY} (a wildcard role does not satisfy it)`, code: "missing_permission" }); return; }
  if (!requesterFromSession(req)) { res.status(401).json({ error: "Authentication required", code: "not_authenticated" }); return; }
  next();
});

const sync = async (id: string, actor: string) => { await (supabase as any).rpc("frozen_debit_request_sync", { p_request_id: id, p_actor: actor }); };   // eslint-disable-line @typescript-eslint/no-explicit-any
const load = async (id: string) => (await supabase.from("frozen_debit_requests").select("*").eq("id", id).maybeSingle()).data as Record<string, any> | null;   // eslint-disable-line @typescript-eslint/no-explicit-any

// POST /admin/frozen-debit/requests
router.post("/requests", async (req, res) => {
  const requester = requesterFromSession(req)!;
  const b = (req.body ?? {}) as Record<string, unknown>;      // requesterId / approverId in the body are never read
  if (!isUuid(b.transactionId) || !isUuid(b.accountId)) { res.status(400).json({ error: "transactionId and accountId are required", code: "invalid_request" }); return; }
  const amount = Number(b.amount);
  if (!Number.isInteger(amount) || amount <= 0) { res.status(400).json({ error: "amount must be a positive whole number of naira", code: "invalid_request" }); return; }
  if (typeof b.reason !== "string" || b.reason.trim().length < 10) { res.status(400).json({ error: "reason of at least 10 characters is required", code: "invalid_request" }); return; }
  if (typeof b.evidenceReference !== "string" || b.evidenceReference.trim().length < 3) { res.status(400).json({ error: "evidenceReference is required", code: "invalid_request" }); return; }
  if (typeof b.purpose !== "string" || !/^[a-z][a-z0-9_]{2,40}$/.test(b.purpose)) { res.status(400).json({ error: "purpose is required", code: "invalid_request" }); return; }
  if (!isUuid(b.destinationAccountId)) { res.status(400).json({ error: "destinationAccountId is required", code: "invalid_request" }); return; }
  if (b.originalTransactionId !== undefined && b.originalTransactionId !== null && !isUuid(b.originalTransactionId)) { res.status(400).json({ error: "originalTransactionId must be a transaction id", code: "invalid_request" }); return; }
  const minutes = b.validMinutes === undefined ? 60 : Number(b.validMinutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) { res.status(400).json({ error: "validMinutes must be 1 to 1440", code: "invalid_request" }); return; }
  const { data, error } = await (supabase as any).rpc("frozen_debit_request_create", { p_requester: requester, p_transaction_id: b.transactionId, p_account_id: b.accountId, p_max_amount: amount, p_reason: b.reason.trim(), p_evidence: b.evidenceReference.trim(), p_purpose: b.purpose, p_destination_account_id: b.destinationAccountId, p_valid_minutes: minutes, p_original_transaction_id: (b.originalTransactionId as string | null | undefined) ?? null });   // eslint-disable-line @typescript-eslint/no-explicit-any
  if (error) { const m = mapDbError(error); res.status(m.status).json(m.body); return; }
  res.status(201).json({ id: data, status: "requested" });
});

// Day 89: the two GET routes are GENUINELY READ-ONLY. They never call the synchronisation and never write a row or an audit event; "effectiveStatus" shows where a request really stands (consumed / expired) when the stored status has not been synchronised yet.
//   The stored status is brought up to date only by the explicit mutation POST /requests/:id/sync (and by consume).
const overridesOf = async (rows: Array<Record<string, any>>) => {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const ids = rows.map((r) => r.override_id).filter(Boolean) as string[]; const map = new Map<string, any>();   // eslint-disable-line @typescript-eslint/no-explicit-any
  if (ids.length) { const { data } = await supabase.from("account_restriction_overrides").select("id, consumed_at, expires_at").in("id", ids); for (const o of data ?? []) map.set((o as any).id, o); }   // eslint-disable-line @typescript-eslint/no-explicit-any
  return map;
};
// GET /admin/frozen-debit/requests?status=  (the status filter applies to the STORED status)
router.get("/requests", async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  if (!["all", "requested", "authorised", "rejected", "cancelled", "expired", "consumed"].includes(status)) { res.status(400).json({ error: "unknown status", code: "invalid_request" }); return; }
  let q = supabase.from("frozen_debit_requests").select("id, transaction_id, account_id, account_owner_id, destination_account_id, purpose, max_amount, requester_id, status, approver_id, override_id, created_at, decided_at, request_expires_at, consumed_at").order("created_at", { ascending: false }).limit(100);
  if (status !== "all") q = q.eq("status", status);
  const first = await q; if (first.error) { res.status(500).json({ error: "could not read requests", code: "database_error" }); return; }
  const rows = (first.data ?? []) as Array<Record<string, any>>; const ov = await overridesOf(rows);   // eslint-disable-line @typescript-eslint/no-explicit-any
  res.json({ requests: rows.map((r) => ({ ...r, effectiveStatus: effectiveRequestStatus(r as any, ov.get(r.override_id) ?? null) })) });   // eslint-disable-line @typescript-eslint/no-explicit-any
});

// GET /admin/frozen-debit/requests/:id  (with the audit trail; read-only)
router.get("/requests/:id", async (req, res) => {
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "invalid id", code: "invalid_request" }); return; }
  const row = await load(req.params.id); if (!row) { res.status(404).json({ error: "not found", code: "not_found" }); return; }
  const ov = await overridesOf([row]);
  const audit = await supabase.from("admin_actions").select("action_type, actor_id, before_state, after_state, reason, metadata, created_at").eq("target_entity_type", "frozen_debit_request").eq("target_entity_id", req.params.id).order("created_at", { ascending: true });
  res.json({ request: { ...row, effectiveStatus: effectiveRequestStatus(row as any, ov.get(row.override_id) ?? null) }, audit: audit.data ?? [] });   // eslint-disable-line @typescript-eslint/no-explicit-any
});

// POST /admin/frozen-debit/requests/:id/sync  (explicit mutation: records consumption or expiry that already happened; verified active holder only; never authorises, consumes or debits)
router.post("/requests/:id/sync", async (req, res) => {
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "invalid id", code: "invalid_request" }); return; }
  const { data, error } = await (supabase as any).rpc("frozen_debit_request_sync", { p_request_id: req.params.id, p_actor: requesterFromSession(req)! });   // eslint-disable-line @typescript-eslint/no-explicit-any
  if (error) { const m = mapDbError(error); res.status(m.status).json(m.body); return; }
  res.json({ id: req.params.id, status: data });
});


const decide = (decision: "approve" | "reject") => async (req: any, res: any) => {      // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "invalid id", code: "invalid_request" }); return; }
  const approver = requesterFromSession(req)!;                 // the approver is the authenticated administrator, never a body value
  const { data, error } = await (supabase as any).rpc("frozen_debit_request_decide", { p_request_id: req.params.id, p_approver: approver, p_decision: decision, p_note: typeof req.body?.note === "string" ? req.body.note : "" });   // eslint-disable-line @typescript-eslint/no-explicit-any
  if (error) { const m = mapDbError(error); res.status(m.status).json(m.body); return; }
  res.json({ id: req.params.id, status: data });
};
router.post("/requests/:id/approve", decide("approve"));
router.post("/requests/:id/reject", decide("reject"));

// POST /admin/frozen-debit/requests/:id/cancel (the requester only)
router.post("/requests/:id/cancel", async (req, res) => {
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "invalid id", code: "invalid_request" }); return; }
  const { data, error } = await (supabase as any).rpc("frozen_debit_request_cancel", { p_request_id: req.params.id, p_actor: requesterFromSession(req)! });   // eslint-disable-line @typescript-eslint/no-explicit-any
  if (error) { const m = mapDbError(error); res.status(m.status).json(m.body); return; }
  res.json({ id: req.params.id, status: data });
});

// POST /admin/frozen-debit/requests/:id/consume (the requester only): makes the ONE bound debit; OFF unless the transaction's type is enabled by the founder
router.post("/requests/:id/consume", async (req, res) => {
  if (!isUuid(req.params.id)) { res.status(400).json({ error: "invalid id", code: "invalid_request" }); return; }
  const actor = requesterFromSession(req)!;
  await sync(req.params.id, actor);
  const r = await load(req.params.id); if (!r) { res.status(404).json({ error: "not found", code: "not_found" }); return; }
  if (r.requester_id !== actor) { res.status(403).json({ error: "Only the requester can consume the authorisation.", code: "not_the_requester" }); return; }
  if (r.status === "consumed") { res.status(409).json({ error: "This authorisation has already been used.", code: "already_consumed", consumedEntryId: r.consumed_entry_id }); return; }
  if (r.status !== "authorised") { res.status(409).json({ error: `This request is ${r.status}, not authorised.`, code: "wrong_state" }); return; }
  const tx = (await supabase.from("transactions").select("transaction_type").eq("id", r.transaction_id).maybeSingle()).data as { transaction_type?: string } | null;
  if (!tx?.transaction_type || !consumptionPermittedFor(tx.transaction_type, enabledTransactionTypes())) {   // A5: the reviewed permitted-use constant (empty) AND the deployment setting
    res.status(409).json({ error: "Consumption is not enabled for this transaction type: what an authorised frozen debit may be used for has not been decided.", code: "consumption_not_enabled" }); return;
  }
  try {
    await debitAccount({ accountId: r.account_id, transactionId: r.transaction_id, amount: Number(r.max_amount), description: "Authorised debit of a restricted account", referenceId: r.id, referenceType: "transaction" });
  } catch (e) {
    await sync(req.params.id, actor);                                  // the answer may have been lost after the debit: reconcile before reporting
    const after = await load(req.params.id);
    if (after?.status === "consumed") { res.status(409).json({ error: "This authorisation has already been used.", code: "already_consumed", consumedEntryId: after.consumed_entry_id }); return; }
    res.status(409).json({ error: "The debit was refused; nothing was consumed.", code: "debit_refused", dbCode: (e as { dbCode?: string }).dbCode ?? null }); return;
  }
  await sync(req.params.id, actor);
  const done = await load(req.params.id);
  res.json({ id: req.params.id, status: done?.status, consumedEntryId: done?.consumed_entry_id ?? null });
});

export default router;
