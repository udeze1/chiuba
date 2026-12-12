import type { Request, Response } from "express";

type P = Request<{ transactionId: string }>;
import { supabase } from "./supabase";
import { paymentProvider } from "./payments";
import { checkApproval, consumeApproval } from "./adminApprovals";
import { getSuspenseAccount } from "./platformAccounts";
import { writeAuditLog } from "./compliance";
import { triggerLiquidityEvent } from "./treasury";
import { executeSuspenseRefund, resolveSuspenseRefund, supabaseRefundStore, type RefundInput, type RefundResult } from "./suspenseRefund";

// R-01 (Day 106): HTTP handlers for the corrected suspense refund. Mounted by routes/admin.ts ONLY when SUSPENSE_EXTERNAL_REFUND_ENABLED === "true" (default OFF: the route keeps answering 503 "paused" until the provider
// assumptions listed in R01_SUSPENSE_REFUND_CORRECTION_AND_TEST_REPORT.md are verified). The route layer keeps the original validations (suspense item exists, is a successful suspense_credit, is still pending), the maker-checker
// approval, the audit event and the finalisation of the suspense item; all money-state logic is in lib/suspenseRefund.ts.

type Item = { id: string; total_amount: number; metadata: Record<string, unknown> | null };

async function loadPendingItem(transactionId: string): Promise<{ item: Item } | { status: number; body: Record<string, unknown> }> {
  const { data } = await supabase.from("transactions").select("id, total_amount, metadata").eq("id", transactionId).eq("transaction_type", "suspense_credit").eq("status", "success").maybeSingle();
  if (!data) return { status: 404, body: { error: "Suspense item not found" } };
  const meta = ((data as Item).metadata ?? {}) as Record<string, unknown>;
  // an item whose refund is in flight is still "pending" until the refund is POSTED; only a finished refund closes it
  if (meta.resolutionStatus !== "pending") return { status: 409, body: { error: `This suspense item is already ${String(meta.resolutionStatus)}` } };
  return { item: data as Item };
}

function respond(res: Response, r: RefundResult, amount: number): void {
  switch (r.kind) {
    case "posted": res.json({ success: true, transactionId: r.transactionId, amount, externalSendSucceeded: true, idempotentReplay: r.replay, message: "Refunded and sent back externally." }); return;
    case "in_progress": res.status(409).json({ success: false, code: "refund_in_progress", transactionId: r.transactionId, state: r.state, error: "A refund for this item is already in progress. Nothing was done now." }); return;
    case "awaiting_provider_outcome": res.status(202).json({ success: false, pending: true, code: "awaiting_provider_outcome", transactionId: r.transactionId, state: r.state, error: "The provider outcome is not confirmed. The refund is held and was NOT resent; check its status before doing anything else." }); return;
    case "provider_failed": res.status(502).json({ success: false, code: "provider_failed", transactionId: r.transactionId, noMoneyMoved: true, error: r.message }); return;
    case "posting_incomplete": res.status(503).json({ success: false, code: "ledger_posting_incomplete", transactionId: r.transactionId, providerConfirmed: true, error: "The provider confirmed the payment but the ledger posting did not finish. Repeat the same request: it completes exactly once." }); return;
    case "refused": res.status(r.httpStatus).json({ success: false, code: r.code, error: r.message }); return;
  }
}

async function finalise(req: P, item: Item, r: Extract<RefundResult, { kind: "posted" }>, reason: string, approval: { requestId: string | null } | null): Promise<void> {
  const meta = (item.metadata ?? {}) as Record<string, unknown>;
  if (meta.resolutionStatus !== "pending") return;      // already finalised by an earlier call
  triggerLiquidityEvent({ eventType: "withdrawal_processed", amount: item.total_amount, referenceId: r.transactionId, referenceType: "transaction" });
  await supabase.from("transactions").update({ metadata: { ...meta, resolutionStatus: "refunded", refundedBy: req.userId, refundedAt: new Date().toISOString(), refundTransactionId: r.transactionId, resolutionReason: reason } }).eq("id", item.id);
  await writeAuditLog({ action: "suspense_refunded", userId: req.userId, entityId: item.id, entityType: "transaction", metadata: { amount: item.total_amount, refundTransactionId: r.transactionId, reason, externalSendSucceeded: true } });
  if (approval) await consumeApproval(approval, { action: "suspense_refund", targetType: "transaction", targetId: item.id, actorId: req.userId });
}

export async function handleSuspenseRefund(req: P, res: Response): Promise<void> {
  const { transactionId } = req.params;
  const { reason, bankCode, bankAccountNumber } = (req.body ?? {}) as { reason?: string; bankCode?: string; bankAccountNumber?: string };
  if (!reason) { res.status(400).json({ error: "reason is required" }); return; }
  try {
    const loaded = await loadPendingItem(transactionId);
    if (!("item" in loaded)) { res.status(loaded.status).json(loaded.body); return; }
    const suspense = await getSuspenseAccount();
    if (!suspense) throw new Error("Suspense account not found");
    const amount = Number(loaded.item.total_amount);
    const approval = await checkApproval({ action: "suspense_refund", targetType: "transaction", targetId: transactionId, amount, requesterId: req.userId, reason });
    if (approval.blocked) { res.status(approval.status).json(approval.body); return; }
    const input: RefundInput = { suspenseTransactionId: transactionId, suspenseAccountId: suspense.id, amount, adminId: req.userId!, reason, bankCode: String(bankCode ?? ""), bankAccountNumber: String(bankAccountNumber ?? "") };
    const result = await executeSuspenseRefund({ provider: paymentProvider, store: supabaseRefundStore() }, input);
    if (result.kind === "posted") await finalise(req, loaded.item, result, reason, approval);
    respond(res, result, amount);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Suspense refund failed" });
  }
}

/** POST /admin/suspense/:transactionId/refund/status-check: resolves an AMBIGUOUS refund from a definite provider answer only. Never sends money. */
export async function handleSuspenseRefundStatusCheck(req: P, res: Response): Promise<void> {
  const { transactionId } = req.params;
  try {
    const loaded = await loadPendingItem(transactionId);
    if (!("item" in loaded)) { res.status(loaded.status).json(loaded.body); return; }
    const suspense = await getSuspenseAccount();
    if (!suspense) throw new Error("Suspense account not found");
    const amount = Number(loaded.item.total_amount);
    const result = await resolveSuspenseRefund({ provider: paymentProvider, store: supabaseRefundStore() },
      { suspenseTransactionId: transactionId, suspenseAccountId: suspense.id, amount, adminId: req.userId!, reason: "status check", bankCode: "-", bankAccountNumber: "-" });
    if (result.kind === "posted") await finalise(req, loaded.item, result, "completed after provider status check", null);
    respond(res, result, amount);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Suspense refund status check failed" });
  }
}
