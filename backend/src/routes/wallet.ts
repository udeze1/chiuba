import { getSpendability } from "../lib/spendability";
import { Router } from "express";
import { runChecked } from "../lib/bookkeeping";
import { customerSafeTransaction } from "../lib/heldDepositReview";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../lib/supabase";
import { emitEvent } from "../lib/events";
import { creditAccount, debitAccount, transferBetweenAccounts } from "../lib/ledger";
import { atomicKeys, postReversalCreditResilient, postFeeChargeResilient } from "../lib/atomicPosting";
import { getChiubaOperatingAccount } from "../lib/platformAccounts";
import { recordOutcome } from "../lib/outcomes";
import { emitSignal, RULES } from "../lib/signals";
import { emitSignalIfMemberCaused, classifyFailureCause } from "../lib/failureAttribution";
import { enforceRules, getUserKycTier, CBN_LIMITS } from "../lib/rules";
import {
  triggerLiquidityEvent,
  lockSettlementReserve,
  releaseSettlementReserve,
  createSettlementForecast,
  fulfillSettlementForecast,
  markForecastFailed,
} from "../lib/treasury";
import { authMiddleware } from "../middleware/auth";
import { requireRecoveryContact } from "../middleware/requireRecoveryContact";
import { transferLimiter, statementLimiter } from "../middleware/rateLimiter";
import { paymentProvider } from "../lib/payments";
import { fetchStatementEntries, fetchPeriodBalances, getAccountCreatedAt, summarize, watMonthRange, type StatementCategory, type StatementStatus } from "../lib/statementData";
import { decryptBuffer } from "../lib/statementEncryption";
import { writeAuditLog } from "../lib/compliance";
import { inspectLedgerEntries, flagLedgerStateUnknown } from "../lib/ledgerInspection";
import { closeAsFailedUnlessMoved } from "../lib/moneyOutcome";
import { findIdempotentReplay, insertIdempotentTransaction, resolveIdempotencyKey, describeIdempotentReplay } from "../lib/idempotency";
import { strictIdempotencyStorageKey, IDEMPOTENCY_KEY_ERROR_BODY } from "../lib/strictIdempotencyKey";
import { mockFundingOnly } from "../lib/mockFunding";
import { callProviderWithAttempts } from "../lib/transactionAttempts";
import { callOutwardProvider, markOutwardPaymentUnknown } from "../lib/outwardPayments";
import { respondWithSafeProviderError, safeClientMessage } from "../lib/customerErrors";
import { calculateFee } from "../lib/fees";
import { ingestSystemEvent } from "../lib/systemIntelligence";
import { blockDuringMaintenance } from "../middleware/maintenanceGate";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { requireBoundPhoneForReads } from "../middleware/requireBoundPhoneForReads";
import { requirePinVerified } from "../middleware/requirePinVerified";
import { auditMoneyMovement } from "../middleware/auditMoneyMovement";
import { requireTransactionAuthorisation } from "../middleware/requireTransactionAuthorisation";
import { requireDeviceSignature } from "../middleware/requireDeviceSignature";
import { isNewDeviceCapExceeded } from "../lib/deviceBinding";
import { isDailyLimitExceeded } from "../lib/dailyLimit";
import { endDateIsInFuture } from "../lib/lagosDate";

import { customerOrigin } from "../lib/transactionOrigin";
const router = Router();
router.use(authMiddleware);

// ─── helpers ────────────────────────────────────────────────────────────────

async function getUserAccount(userId: string) {
  const { data, error } = await supabase
    .from("accounts")
    .select("id, account_number, balance, account_status, provider, provider_reference")
    .eq("owner_id", userId)
    .eq("account_status", "active")
    .single();
  if (error || !data) {
    console.error("[getUserAccount] error:", error?.message);
    return null;
  }
  return data;
}

// ─── GET /wallet/balance ─────────────────────────────────────────────────────
router.get("/balance", requireBoundPhoneForReads, async (req, res) => {
  try {
    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }
    // D-K5: `balance` stays the RECORDED ledger balance (unchanged). `spendableBalance` is what the customer may use right now: the same balance when verification conditions are met, 0 while a restriction
    // holds (money received before verification is kept and shown, never spendable until then). Derived on read; nothing is journalled.
    const spend = await getSpendability(req.userId);
    res.json({
      success: true,
      balance: account.balance,
      spendableBalance: spend.spendable ? account.balance : 0,
      restricted: !spend.spendable,
      restrictedReason: spend.reason,
      accountNumber: account.account_number,
      accountId: account.id,
      status: account.account_status,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch balance") });
  }
});

// ─── GET /wallet/account-details ───────────────────────────────────────────────
// Powers the Add Money / Bank Transfer screen — the real account number, real
// account holder name, and the real assigned virtual-account provider (or
// null, for a user who registered without completing identity verification
// and so was never assigned a real VFD virtual account — see auth.ts's
// createUserAccount). Frontend-only integration gap found and closed during
// a frontend production-readiness pass: no existing route exposed
// accounts.provider/provider_reference, so the Add Money screen had no way
// to show a real bank name without hardcoding one.
router.get("/account-details", requireBoundPhoneForReads, async (req, res) => {
  try {
    const [account, profileRes] = await Promise.all([
      getUserAccount(req.userId),
      supabase.from("profiles").select("full_name").eq("user_id", req.userId).maybeSingle(),
    ]);

    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }

    res.json({
      success: true,
      accountNumber: account.account_number,
      fullName: profileRes.data?.full_name ?? null,
      provider: account.provider,
      providerReference: account.provider_reference,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch account details") });
  }
});

// ─── Recipient resolution & history (Profile & Settings Production Pass, 2026-07-22) ──
// Closes a real, live safety gap found while auditing ChiubaTransferScreen/
// OtherBankTransferScreen: both screens locally fabricated a plausible-looking
// recipient name for ANY typed identifier (a random name from a fixed list,
// or a hardcoded mock directory) before the user ever confirmed a transfer —
// meaning a user could believe they'd verified who they were sending to when
// nothing had actually been checked. Both routes below are read-only wrappers
// around lookups the real transfer/withdraw routes already perform at
// submission time (the `accounts` lookup in POST /wallet/transfer, and
// paymentProvider.nameEnquiry() in POST /wallet/withdraw) — no new business
// logic, just a pre-flight preview of what would happen anyway.

// GET /wallet/resolve-recipient?accountNumber=  — CHiUBA-to-CHiUBA preview
router.get("/resolve-recipient", requireBoundDevice, async (req, res) => {
  const { accountNumber } = req.query as { accountNumber?: string };
  if (!accountNumber) {
    res.status(400).json({ error: "accountNumber is required" });
    return;
  }

  try {
    const { data: account } = await supabase
      .from("accounts")
      .select("id, owner_id, owner_type, account_status")
      .eq("account_number", accountNumber)
      .eq("owner_type", "user")
      .maybeSingle();

    if (!account || account.account_status !== "active") {
      res.status(404).json({ success: false, error: "No Chiuba account found for this number" });
      return;
    }

    if (account.owner_id === req.userId) {
      res.status(400).json({ success: false, error: "You can't send money to your own account" });
      return;
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, profile_image_url")
      .eq("user_id", account.owner_id)
      .maybeSingle();

    res.json({
      success: true,
      accountName: profile?.full_name ?? "Chiuba member",
      profileImageUrl: profile?.profile_image_url ?? null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to resolve recipient") });
  }
});

// GET /wallet/resolve-bank-account?bankCode=&accountNumber=  — other-bank preview
router.get("/resolve-bank-account", requireBoundDevice, async (req, res) => {
  const { bankCode, accountNumber } = req.query as { bankCode?: string; accountNumber?: string };
  if (!bankCode || !accountNumber) {
    res.status(400).json({ error: "bankCode and accountNumber are required" });
    return;
  }

  try {
    const result = await paymentProvider.nameEnquiry(accountNumber, bankCode);
    if (!result.success) {
      res.status(404).json({ success: false, error: "Could not verify this bank account" });
      return;
    }
    res.json({ success: true, accountName: result.accountName });
  } catch (err: unknown) {
    respondWithSafeProviderError(req, res, err, "resolve_bank_account");
  }
});

const RECENT_RECIPIENTS_LOOKBACK = 200; // recent successful transactions scanned to derive distinct recipients
const RECENT_RECIPIENTS_LIMIT = 8;

// GET /wallet/recent-recipients — real past CHiUBA-to-CHiUBA transfer recipients,
// most recent first, deduped by account number. Empty until the user has
// actually completed a transfer — never seeded or fabricated.
router.get("/recent-recipients", requireBoundPhoneForReads, async (req, res) => {
  try {
    const { data: txs, error } = await supabase
      .from("transactions")
      .select("metadata, created_at")
      .eq("initiated_by", req.userId)
      .eq("transaction_type", "transfer")
      .eq("status", "success")
      .order("created_at", { ascending: false })
      .limit(RECENT_RECIPIENTS_LOOKBACK);
    if (error) throw error;

    const seen = new Set<string>();
    const accountNumbers: string[] = [];
    for (const tx of txs ?? []) {
      const meta = tx.metadata as Record<string, unknown> | null;
      const accNum = meta?.recipient_account_number as string | undefined;
      if (accNum && !seen.has(accNum)) {
        seen.add(accNum);
        accountNumbers.push(accNum);
        if (accountNumbers.length >= RECENT_RECIPIENTS_LIMIT) break;
      }
    }

    if (accountNumbers.length === 0) {
      res.json({ success: true, recipients: [] });
      return;
    }

    const { data: accounts } = await supabase
      .from("accounts")
      .select("account_number, owner_id")
      .in("account_number", accountNumbers);
    const ownerByAccountNumber = new Map((accounts ?? []).map(a => [a.account_number, a.owner_id]));

    const ownerIds = [...new Set([...ownerByAccountNumber.values()])];
    const { data: profiles } = ownerIds.length
      ? await supabase.from("profiles").select("user_id, full_name, profile_image_url").in("user_id", ownerIds)
      : { data: [] as { user_id: string; full_name: string | null; profile_image_url: string | null }[] };
    const profileByOwnerId = new Map((profiles ?? []).map(p => [p.user_id, p]));

    const recipients = accountNumbers.map(accNum => {
      const ownerId = ownerByAccountNumber.get(accNum);
      const profile = ownerId ? profileByOwnerId.get(ownerId) : undefined;
      return {
        accountNumber: accNum,
        name: profile?.full_name ?? "Chiuba member",
        profileImageUrl: profile?.profile_image_url ?? null,
      };
    });

    res.json({ success: true, recipients });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch recent recipients") });
  }
});

// GET /wallet/recent-external-recipients — real past other-bank withdrawal
// recipients, deduped by (bankCode, accountNumber). Same empty-until-real-
// history rule as above.
router.get("/recent-external-recipients", requireBoundPhoneForReads, async (req, res) => {
  try {
    const { data: txs, error } = await supabase
      .from("transactions")
      .select("metadata, created_at")
      .eq("initiated_by", req.userId)
      .eq("transaction_type", "withdrawal")
      .eq("status", "success")
      .order("created_at", { ascending: false })
      .limit(RECENT_RECIPIENTS_LOOKBACK);
    if (error) throw error;

    const seen = new Set<string>();
    const recipients: { bankCode: string; accountNumber: string; accountName: string }[] = [];
    for (const tx of txs ?? []) {
      const meta = tx.metadata as Record<string, unknown> | null;
      const bankCode = meta?.bank_code as string | undefined;
      const accNum = meta?.bank_account_number as string | undefined;
      const beneficiaryName = meta?.beneficiary_name as string | undefined;
      if (!bankCode || !accNum) continue;
      const key = `${bankCode}:${accNum}`;
      if (seen.has(key)) continue;
      seen.add(key);
      recipients.push({ bankCode, accountNumber: accNum, accountName: beneficiaryName ?? "Account holder" });
      if (recipients.length >= RECENT_RECIPIENTS_LIMIT) break;
    }

    res.json({ success: true, recipients });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch recent recipients") });
  }
});

// ─── GET /wallet/account-limits ────────────────────────────────────────────────
// Powers the Account Limits screen — reads the same CBN_LIMITS/getUserKycTier
// that enforceRules() enforces against, so what's shown can never drift from
// what's actually allowed.
router.get("/account-limits", requireBoundPhoneForReads, async (req, res) => {
  try {
    const [account, tier, profileRes] = await Promise.all([
      getUserAccount(req.userId),
      getUserKycTier(req.userId),
      supabase.from("profiles").select("full_name").eq("user_id", req.userId).maybeSingle(),
    ]);

    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }

    const tiers = Object.entries(CBN_LIMITS)
      .map(([tierNumber, limits]) => ({ tier: Number(tierNumber), ...limits }))
      .sort((a, b) => a.tier - b.tier);

    res.json({
      success: true,
      accountNumber: account.account_number,
      fullName: profileRes.data?.full_name ?? null,
      currentTier: tier,
      tiers,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch account limits") });
  }
});

// ─── GET /wallet/transactions ─────────────────────────────────────────────────
// Query params: ?page=1&limit=20
router.get("/transactions", requireBoundPhoneForReads, async (req, res) => {
  const page  = Math.max(1, parseInt(req.query.page as string) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
  const offset = (page - 1) * limit;

  try {
    const { data, count, error } = await supabase
      .from("transactions")
      .select("*", { count: "exact" })
      // OW-84: a chargeback refund is INITIATED by the admin who authorised it (the true actor) but BELONGS to the customer who receives it
      // (metadata.beneficiary_user_id), so history must include it for the beneficiary, not only transactions the customer initiated.
      .or(`initiated_by.eq.${req.userId},and(transaction_type.eq.refund,metadata->>beneficiary_user_id.eq.${req.userId})`)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      res.status(500).json({ error: "Failed to fetch transactions" });
      return;
    }

    res.json({
      success: true,
      // a row the customer did not initiate (a refund an admin authorised) never exposes the admin's identity to the customer; the admin stays in the audit trail
      transactions: (data ?? []).map(tx => {
        if (tx.initiated_by === req.userId) return tx;
        const { adminActorId: _admin, _actorId: _actor, ...safeMetadata } = ((tx.metadata ?? {}) as Record<string, unknown>);   // DR-TL3: the posting-origin marker names the administrator too
        return { ...tx, initiated_by: null, metadata: safeMetadata };
      }).map(customerSafeTransaction),     // D-MF-15: provider evidence and staging pointers never reach a customer; a held deposit says "held for review"
      pagination: { page, limit, total: count ?? 0, totalPages: Math.ceil((count ?? 0) / limit) },
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch transactions") });
  }
});

// ─── GET /wallet/ledger ───────────────────────────────────────────────────────
// Raw immutable ledger entries — the source of financial truth
// Query params: ?page=1&limit=20
router.get("/ledger", requireBoundPhoneForReads, async (req, res) => {
  const page  = Math.max(1, parseInt(req.query.page as string) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
  const offset = (page - 1) * limit;

  try {
    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    const { data, count, error } = await supabase
      .from("ledger_entries")
      .select("*", { count: "exact" })
      .eq("account_id", account.id)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      res.status(500).json({ error: "Failed to fetch ledger" });
      return;
    }

    res.json({
      success: true,
      entries: data ?? [],
      pagination: { page, limit, total: count ?? 0, totalPages: Math.ceil((count ?? 0) / limit) },
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch ledger") });
  }
});

// ─── GET /wallet/statement ────────────────────────────────────────────────────
// The user-facing transaction history — one month's page at a time, across
// BOTH daily-utility and group-savings products, since both write through the
// same account ledger. Reads by account_id (not transactions.initiated_by)
// because a group payout's initiator is the group leader, not the recipient —
// account_id is the only correct lens for "what happened to *my* money."
// Query params: ?month=1-12&year=YYYY&category=&status= (defaults to current month, all/all)
router.get("/statement", requireBoundDevice, async (req, res) => {
  const now = new Date();
  const month = Math.min(12, Math.max(1, parseInt(req.query.month as string) || now.getMonth() + 1));
  const year = parseInt(req.query.year as string) || now.getFullYear();
  const category = (req.query.category as string) || "all";
  const status = (req.query.status as string) || "all";

  // The month is a Nigerian calendar month (WAT), not a UTC one: see watMonthRange.
  const { start: rangeStart, end: rangeEnd } = watMonthRange(year, month);

  try {
    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }

    const [entries, accountCreatedAt, balances] = await Promise.all([
      fetchStatementEntries({
        accountId: account.id,
        userId: req.userId,
        startDate: rangeStart,
        endDate: rangeEnd,
        category: category as StatementCategory | "all",
        status: status as StatementStatus | "all",
      }),
      getAccountCreatedAt(account.id),
      fetchPeriodBalances({ accountId: account.id, startDate: rangeStart, endDate: rangeEnd }),
    ]);

    const totals = summarize(entries);
    // opening + money in - money out = closing, from the ledger. Only meaningful for the unfiltered month (a filter
    // shows part of the movements), so it is null when a filter is on.
    const unfiltered = category === "all" && status === "all";
    const balancesReconcile = unfiltered ? balances.openingBalance + totals.totalIn - totals.totalOut === balances.closingBalance : null;

    res.json({
      success: true,
      month,
      year,
      period: { start: rangeStart, end: rangeEnd, timeZone: "Africa/Lagos" },
      summary: { ...totals, openingBalance: balances.openingBalance, closingBalance: balances.closingBalance, balancesReconcile },
      // The wallet's balance right now, shown apart from the period's opening/closing balances.
      currentBalance: { amount: account.balance, asOf: new Date().toISOString() },
      entries,
      accountCreatedAt,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch statement") });
  }
});

// ─── POST /wallet/statement/download-request ─────────────────────────────────
// Kicks off async PDF/CSV generation (backend/src/lib/scheduler.ts's
// statement_generation job does the actual work) — never generated inline,
// since rendering + encrypting + uploading a large account's statement
// shouldn't hold an HTTP connection open.
// Body: { startDate, endDate (YYYY-MM-DD), category?, format, includeBalance?, includeAddress?, passwordProtect? }
const MAX_STATEMENT_RANGE_DAYS = 366 * 2;

router.post("/statement/download-request", requireBoundDevice, statementLimiter, async (req, res) => {
  const { startDate, endDate, category, format, includeBalance, includeAddress, passwordProtect } = req.body;

  if (!startDate || !endDate || !format || (format !== "pdf" && format !== "csv")) {
    res.status(400).json({ error: "startDate, endDate, and a valid format ('pdf' or 'csv') are required" });
    return;
  }
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
    res.status(400).json({ error: "Invalid date range" });
    return;
  }
  const rangeDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
  if (rangeDays > MAX_STATEMENT_RANGE_DAYS) {
    res.status(400).json({ error: "Statement range cannot exceed 2 years" });
    return;
  }
  // A plain YYYY-MM-DD is a LAGOS calendar day (as everywhere in the statement code): compare it with today's Lagos date, not with UTC midnight (which wrongly refused "today" from 00:00 to 01:00 WAT).
  if (endDateIsInFuture(endDate)) {
    res.status(400).json({ error: "End date cannot be in the future" });
    return;
  }

  try {
    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }

    // Duplicate-request prevention — one in-flight generation per user at a time.
    const { data: existing } = await supabase
      .from("statement_requests")
      .select("id, status")
      .eq("user_id", req.userId)
      .in("status", ["pending", "processing"])
      .maybeSingle();

    if (existing) {
      res.status(202).json({ success: true, requestId: existing.id, status: existing.status, duplicate: true });
      return;
    }

    const { data: created, error: insertError } = await supabase
      .from("statement_requests")
      .insert({
        user_id: req.userId,
        account_id: account.id,
        start_date: startDate,
        end_date: endDate,
        category: category ?? "all",
        format,
        include_balance: !!includeBalance,
        include_address: !!includeAddress,
        password_protect: !!passwordProtect,
      })
      .select("id, status")
      .single();

    if (insertError || !created) {
      res.status(500).json({ error: "Failed to create statement request" });
      return;
    }

    await writeAuditLog({
      action: "statement_requested",
      userId: req.userId,
      entityId: created.id,
      entityType: "statement_request",
      metadata: { startDate, endDate, category: category ?? "all", format },
    });

    res.status(202).json({ success: true, requestId: created.id, status: created.status });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to request statement") });
  }
});

// ─── GET /wallet/statement/download-request/:id ──────────────────────────────
// Status poll. Never exposes another user's request — always scoped to req.userId.
router.get("/statement/download-request/:id", requireBoundDevice, async (req, res) => {
  try {
    const { data: request, error } = await supabase
      .from("statement_requests")
      .select("id, status, format, expires_at, error_message, requested_at, completed_at")
      .eq("id", req.params.id)
      .eq("user_id", req.userId)
      .maybeSingle();

    if (error || !request) {
      res.status(404).json({ error: "Statement request not found" });
      return;
    }

    const isExpired = request.status === "completed" && request.expires_at && new Date(request.expires_at) < new Date();

    res.json({
      success: true,
      requestId: request.id,
      status: isExpired ? "expired" : request.status,
      format: request.format,
      errorMessage: request.error_message,
      requestedAt: request.requested_at,
      completedAt: request.completed_at,
      downloadUrl: request.status === "completed" && !isExpired ? `/wallet/statement/download-request/${request.id}/file` : null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to check statement status") });
  }
});

// ─── GET /wallet/statement/download-request/:id/file ─────────────────────────
// Decrypts server-side and streams — the client never sees a raw storage URL
// or the encryption key. Ownership + expiry re-checked here, not just at poll time.
router.get("/statement/download-request/:id/file", requireBoundDevice, async (req, res) => {
  try {
    const { data: request, error } = await supabase
      .from("statement_requests")
      .select("id, status, format, file_path, file_iv, expires_at, start_date, end_date")
      .eq("id", req.params.id)
      .eq("user_id", req.userId)
      .maybeSingle();

    if (error || !request) {
      res.status(404).json({ error: "Statement request not found" });
      return;
    }
    if (request.status !== "completed" || !request.file_path || !request.file_iv) {
      res.status(409).json({ error: "Statement is not ready yet" });
      return;
    }
    if (request.expires_at && new Date(request.expires_at) < new Date()) {
      res.status(410).json({ error: "This statement has expired. Please request a new one." });
      return;
    }

    const { data: fileData, error: downloadError } = await supabase.storage.from("statements").download(request.file_path);
    if (downloadError || !fileData) {
      res.status(500).json({ error: "Failed to retrieve statement file" });
      return;
    }

    const encrypted = Buffer.from(await fileData.arrayBuffer());
    const decrypted = decryptBuffer(encrypted, request.file_iv);

    await writeAuditLog({
      action: "statement_downloaded",
      userId: req.userId,
      entityId: request.id,
      entityType: "statement_request",
      metadata: { format: request.format },
    });

    const filename = `Chiuba-Statement-${request.start_date}-to-${request.end_date}.${request.format}`;
    res.setHeader("Content-Type", request.format === "pdf" ? "application/pdf" : "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(decrypted);
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to download statement") });
  }
});

// ─── POST /wallet/deposit ─────────────────────────────────────────────────────
// Fund the wallet (in production this comes from a VFD webhook after bank transfer)
// Body: { amount }
router.post("/deposit", mockFundingOnly, auditMoneyMovement("deposit"), blockDuringMaintenance, requireBoundDevice, requirePinVerified, requireDeviceSignature, async (req, res) => {
  const { amount, idempotencyKey: clientIdempotencyKey } = req.body;

  if (!amount || typeof amount !== "number" || amount <= 0) {
    res.status(400).json({ error: "Valid amount is required" });
    return;
  }
  if (amount > 5_000_000) {
    res.status(400).json({ error: "Single deposit cannot exceed ₦5,000,000" });
    return;
  }

  // Rollout plumbing for a future mandatory-idempotency requirement (see
  // lib/idempotency.ts) — accepts a client key exactly as before, generates
  // one server-side (and logs the gap) only when the client omits it.
  // LR-057 / OW-83: STRICT key (no generated fallback). Refused 400 before any database call when missing, empty, blank, non-string, over-long or badly formed.
  const idempotencyKey = strictIdempotencyStorageKey(clientIdempotencyKey, req.userId);
  if (!idempotencyKey) {
    res.status(400).json(IDEMPOTENCY_KEY_ERROR_BODY);
    return;
  }

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      const { statusCode, body } = describeIdempotentReplay(replay, "deposit");
      res.status(statusCode).json(body);
      return;
    }

    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }

    // CBN tier balance limit check
    const depositRule = await enforceRules(req.userId, "deposit", { amount });
    if (!depositRule.allowed) {
      res.status(403).json({ error: depositRule.reason, decision: depositRule.decision });
      return;
    }

    const transactionId = uuidv4();
    const reference = `DEP-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    // 1. Create transaction record — a concurrent duplicate request that wins
    // the idempotency_key race lands here as a graceful replay, not a 500.
    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "deposit", ...customerOrigin(req.userId),
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: { account_id: account.id, source: "api" },
      });
    } catch (err) {
      console.error("[wallet/deposit] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      const { statusCode, body } = describeIdempotentReplay(txInsert.transaction, "deposit");
      res.status(statusCode).json(body);
      return;
    }

    // 2. Track expected settlement with VFD (deposit is in-transit until VFD confirms)
    const expectedTime = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // +30 min
    const forecastId = await createSettlementForecast({ source: paymentProvider.name, expectedAmount: amount, expectedTime, transactionId });

    // 3. Verify with payment provider (attempt-tracked, retried on transient failure)
    const vfdResult = await callProviderWithAttempts(transactionId, () => paymentProvider.deposit(reference, amount));

    if (!vfdResult.success) {
      await supabase.from("transactions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", transactionId);
      if (forecastId) await markForecastFailed(forecastId);
      const failedEvent = await emitEvent({
        eventType: "transfer_failed",
        aggregateId: req.userId,
        aggregateType: "user",
        payload: { transactionId, amount, type: "deposit", reason: vfdResult.message ?? "provider_rejected", attribution: classifyFailureCause({ source: "provider_response" }) },
        amount,
        transactionId,
        initiatedBy: req.userId,
        source: "wallet",
      });
      await Promise.all([
        recordOutcome({ transactionId, eventId: failedEvent.id, operationType: "deposit", product: "daily_utilities", status: "failed", amount, happyPath: false, frictionType: "reversal", failureReason: "mfb_rejected" }),
        emitSignalIfMemberCaused({ source: "provider_response" }, { userId: req.userId, eventId: failedEvent.id, eventType: "transfer_failed", ruleId: RULES.DEPOSIT_FAILED, signalCore: "stability", rawSignal: -0.2, signalDirection: "negative", intentClass: "neutral", productType: "daily_utilities", transactionId }).catch(err => console.error("[SIGNAL] deposit transfer_failed failed:", (err as Error).message)),
      ]);
      res.status(502).json({ error: "Payment provider rejected deposit" });
      return;
    }

    // VFD confirmed — mark forecast as received
    if (forecastId) await fulfillSettlementForecast(forecastId);

    // 4. Credit the ledger — the ONLY place balance changes
    const ledgerResult = await creditAccount({
      accountId: account.id,
      transactionId,
      amount,
      description: `Deposit: ${reference}`,
      referenceType: "deposit",
    });

    // 5. Mark success + record provider reference
    await Promise.all([
      supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId),
      supabase.from("payment_references").insert({
        transaction_id: transactionId,
        provider: paymentProvider.name,
        provider_reference: vfdResult.providerReference,
        status: "success",
        response_payload: { reference: vfdResult.reference, message: vfdResult.message },
      }),
    ]);

    // 6. Emit audit event
    const depositEvent = await emitEvent({
      eventType: "transfer_completed",
      aggregateId: req.userId,
      aggregateType: "user",
      payload: { transactionId, account_id: account.id, amount, type: "deposit", reference, balanceBefore: ledgerResult.balanceBefore, balanceAfter: ledgerResult.balanceAfter },
      amount,
      transactionId,
      initiatedBy: req.userId,
      source: "wallet",
    });

    await Promise.all([
      recordOutcome({ transactionId, eventId: depositEvent.id, operationType: "deposit", product: "daily_utilities", status: "success", amount }),
      emitSignal({ userId: req.userId, eventId: depositEvent.id, eventType: "transfer_completed", ruleId: RULES.DEPOSIT_SUCCESS, signalCore: "stability", rawSignal: 0.3, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId }),
    ]);

    triggerLiquidityEvent({ eventType: "deposit_received", amount, referenceId: transactionId, referenceType: "transaction" });

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      amount,
      balanceBefore: ledgerResult.balanceBefore,
      balanceAfter: ledgerResult.balanceAfter,
      message: "Deposit successful",
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Deposit failed");
    res.status(500).json({ error: message });
  }
});

// ─── POST /wallet/transfer ────────────────────────────────────────────────────
// Wallet-to-wallet transfer between CHiUBA users — pure internal ledger
// movement, never touches VFD (both accounts already sit inside CHiUBA's own
// custody; only external transfers/withdrawals leave via the PaymentProvider).
// Recipient is identified by their permanent VFD virtual account number —
// the single financial identity used for both internal and external
// transfers. Phone-number lookup is a possible future convenience layer that
// would resolve to this same account number, not a separate transfer
// identity — deliberately not built in this pass.
// Body: { recipientAccountNumber, amount, description? }
// Rate limit: max 5 transfers/min per user (spec Layer D)
router.post("/transfer", transferLimiter, auditMoneyMovement("transfer"), blockDuringMaintenance, requireRecoveryContact, requireBoundDevice, requirePinVerified, requireDeviceSignature, requireTransactionAuthorisation("transfer"), async (req, res) => {
  const { recipientAccountNumber, amount, description, idempotencyKey: clientIdempotencyKey } = req.body;

  if (!recipientAccountNumber || !amount || typeof amount !== "number" || amount <= 0) {
    res.status(400).json({ error: "A recipient account number and a valid amount are required" });
    return;
  }
  if (amount < 1) {
    res.status(400).json({ error: "Minimum transfer amount is ₦1" });
    return;
  }

  const idempotencyKey = resolveIdempotencyKey({ clientKey: clientIdempotencyKey, route: "wallet.transfer", userId: req.userId });

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      const { statusCode, body } = describeIdempotentReplay(replay, "transfer");
      res.status(statusCode).json(body);
      return;
    }

    const senderAccount = await getUserAccount(req.userId);
    if (!senderAccount) {
      res.status(404).json({ error: "Your account was not found or is not active" });
      return;
    }

    // CBN tier daily limit check
    const transferRule = await enforceRules(req.userId, "transfer", { amount });
    if (!transferRule.allowed) {
      res.status(403).json({ error: transferRule.reason, decision: transferRule.decision });
      return;
    }

    if (senderAccount.account_number === recipientAccountNumber) {
      res.status(400).json({ error: "Cannot transfer to your own account" });
      return;
    }

    const { data: recipientAccount, error: recipientError } = await supabase
      .from("accounts")
      .select("id, account_number, account_status, owner_id")
      .eq("account_number", recipientAccountNumber)
      .eq("account_status", "active")
      .single();

    if (recipientError || !recipientAccount) {
      res.status(404).json({ error: "Recipient account not found" });
      return;
    }
    const recipientAccountNumberResolved = recipientAccount.account_number;

    // Quick pre-check (row lock inside RPC enforces atomically)
    if (senderAccount.balance < amount) {
      res.status(400).json({ error: "Insufficient funds" });
      return;
    }

    const transactionId = uuidv4();
    const reference = `TRF-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const narration = description ?? `Transfer to ${recipientAccountNumberResolved}`;

    // First-transfer detection (MM-28) — checked before this transfer is
    // recorded, so "is this the first" reflects prior history only.
    const { count: priorTransferCount } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("initiated_by", req.userId)
      .eq("transaction_type", "transfer")
      .eq("status", "success");
    const isFirstTransfer = (priorTransferCount ?? 0) === 0;

    // 1. Create transaction record
    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "transfer", ...customerOrigin(req.userId),
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        initiated_by: req.userId,
        idempotency_key: idempotencyKey ?? null,
        metadata: {
          sender_account_id: senderAccount.id,
          recipient_account_id: recipientAccount.id,
          sender_account_number: senderAccount.account_number,
          recipient_account_number: recipientAccountNumberResolved,
          description: narration,
        },
      });
    } catch (err) {
      if (isNewDeviceCapExceeded(err)) {          // the database trigger refused this insert: a newly replaced device is over its 24-hour cap
        res.status(403).json({ error: err.message, code: "NEW_DEVICE_CAP_EXCEEDED" });
        return;
      }
      if (isDailyLimitExceeded(err)) {          // the database reservation trigger refused this insert: a concurrent request used the remaining daily budget
        res.status(403).json({ error: err.message, code: "DAILY_LIMIT_EXCEEDED" });
        return;
      }
      console.error("[wallet/transfer] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      const { statusCode, body } = describeIdempotentReplay(txInsert.transaction, "transfer");
      res.status(statusCode).json(body);
      return;
    }

    // 2. Atomic debit + credit — one Postgres transaction, no partial state possible
    let result;
    try {
      result = await transferBetweenAccounts({
        senderAccountId: senderAccount.id,
        recipientAccountId: recipientAccount.id,
        transactionId,
        amount,
        description: narration,
      });
    } catch (transferErr) {
      // The transfer call threw. That does not say whether the money moved, so the LEDGER decides:
      //   both entries exist   -> it moved: carry on as a successful transfer (balances come from the entries);
      //   none                 -> nothing moved: close as failed (below);
      //   partial / unreadable -> unknown: leave it pending, flag for an operator; never fail, refund or retry.
      const inspected = await inspectLedgerEntries(transactionId, [
        { accountId: senderAccount.id, entryType: "debit" }, { accountId: recipientAccount.id, entryType: "credit" },
      ]);
      if (inspected.state === "posted") {
        console.error("[wallet/transfer] transfer call errored but the ledger shows it posted; continuing as completed", { transactionId });
        const [debit, credit] = inspected.entries;
        result = {
          senderBalanceBefore: Number(debit.balance_before), senderBalanceAfter: Number(debit.balance_after),
          recipientBalanceBefore: Number(credit.balance_before), recipientBalanceAfter: Number(credit.balance_after),
        };
      } else if (inspected.state === "partial" || inspected.state === "unreadable") {
        await flagLedgerStateUnknown({ transactionId, operationType: "transfer", amount, accountId: senderAccount.id, reason: `transfer_ledger_state_unknown: ${inspected.detail}` });
        res.status(202).json({
          success: true, status: "processing", transactionId, reference, amount,
          message: "Your transfer is being checked. Please do not try again. Check History for the result.",
        });
        return;
      } else {
      // Real ledger-level failure (not the earlier clean "insufficient
      // funds" 400 pre-check) — MM-05, previously never emitted anywhere
      // despite having a real notification-mapping case waiting for it.
      // Closed atomically: under the transaction lock the guarded transfer takes, the ledger is read again. If a delayed statement moved the money after
      // the verdict above, this is not a failure: flag it and let reconciliation settle it from the ledger.
      const closedTransfer = await closeAsFailedUnlessMoved(transactionId);
      if (closedTransfer.kind === "moved") {
        await flagLedgerStateUnknown({ transactionId, operationType: "transfer", amount, accountId: senderAccount.id, reason: "transfer_moved_after_failure_verdict: a delayed statement committed" });
        res.status(202).json({
          success: true, status: "processing", transactionId, reference, amount,
          message: "Your transfer is being checked. Please do not try again. Check History for the result.",
        });
        return;
      }
      const failMessage = transferErr instanceof Error ? transferErr.message : "Transfer failed";
      const failedEvent = await emitEvent({
        eventType: "transfer_failed",
        aggregateId: req.userId,
        aggregateType: "user",
        payload: {
          transactionId, amount, recipientAccountNumber: recipientAccountNumberResolved, reason: failMessage,
          // MM-05's template reads balance/shortfall — populated even though
          // this branch is a genuine ledger failure, not the earlier clean
          // insufficient-funds 400, so the notification still renders sensibly.
          balance: senderAccount.balance,
          shortfall: Math.max(0, amount - senderAccount.balance),
        },
        amount,
        transactionId,
        initiatedBy: req.userId,
        source: "wallet",
      });
      await Promise.all([
        recordOutcome({ transactionId, eventId: failedEvent.id, operationType: "transfer", product: "daily_utilities", status: "failed", amount, happyPath: false, frictionType: "retry", failureReason: "system_error" }),
        emitSignalIfMemberCaused(/insufficient/i.test(failMessage) ? { source: "none" } : { source: "ledger_error" }, { userId: req.userId, eventId: failedEvent.id, eventType: "transfer_failed", ruleId: RULES.TRANSFER_FAILED, signalCore: "engagement", rawSignal: -0.2, signalDirection: "negative", intentClass: "neutral", productType: "daily_utilities", transactionId }).catch(err => console.error("[SIGNAL] transfer_failed failed:", (err as Error).message)),
      ]);
      throw transferErr;
      }
    }

    // 3. Mark success
    await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId);

    // 4. Emit events for both parties
    const [transferEvent, receivedEvent] = await Promise.all([
      emitEvent({
        eventType: "transfer_completed",
        aggregateId: req.userId,
        aggregateType: "user",
        payload: { transactionId, type: "sent", amount, recipientAccountNumber: recipientAccountNumberResolved, senderBalanceBefore: result.senderBalanceBefore, senderBalanceAfter: result.senderBalanceAfter },
        amount,
        transactionId,
        initiatedBy: req.userId,
        destinationId: recipientAccount.owner_id,
        source: "wallet",
      }),
      emitEvent({
        eventType: "transfer_completed",
        aggregateId: recipientAccount.owner_id,
        aggregateType: "user",
        payload: { transactionId, type: "received", amount, senderAccountNumber: senderAccount.account_number, recipientBalanceBefore: result.recipientBalanceBefore, recipientBalanceAfter: result.recipientBalanceAfter },
        amount,
        transactionId,
        initiatedBy: req.userId,
        destinationId: recipientAccount.owner_id,
        source: "wallet",
      }),
    ]);

    if (isFirstTransfer) {
      await emitEvent({
        eventType: "first_transfer_completed",
        aggregateId: req.userId,
        aggregateType: "user",
        payload: { transactionId, amount, recipientAccountNumber: recipientAccountNumberResolved },
        amount,
        transactionId,
        initiatedBy: req.userId,
        source: "wallet",
      }).catch(err => console.error("[EVENTS] first_transfer_completed failed:", (err as Error).message));
    }

    await Promise.all([
      recordOutcome({ transactionId, eventId: transferEvent.id, operationType: "transfer", product: "daily_utilities", status: "success", amount }),
      emitSignal({ userId: req.userId, eventId: transferEvent.id, eventType: "transfer_completed", ruleId: RULES.TRANSFER_COMPLETED, signalCore: "engagement", rawSignal: 0.3, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId }),
      // Found during Intelligence Layer coverage audit: only the sender ever
      // got a signal — the recipient's own trust/capacity pipeline never
      // heard about money they received, even though receiving reflects on
      // their financial identity too (an active social/financial network).
      emitSignal({ userId: recipientAccount.owner_id, eventId: receivedEvent.id, eventType: "transfer_completed", ruleId: RULES.TRANSFER_COMPLETED, signalCore: "stability", rawSignal: 0.2, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId }).catch(err => console.error("[SIGNAL] recipient transfer_completed failed:", (err as Error).message)),
    ]);

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      amount,
      recipientAccountNumber: recipientAccountNumberResolved,
      newBalance: result.senderBalanceAfter,
      message: "Transfer successful",
    });
  } catch (err: unknown) {
    const message = safeClientMessage(err, "Transfer failed");
    const status = message === "Insufficient funds" ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

// ─── POST /wallet/withdraw ────────────────────────────────────────────────────
// Withdraw to a Nigerian bank account via VFD
// Body: { bankCode, bankAccountNumber, amount, description? }
router.post("/withdraw", auditMoneyMovement("withdraw"), blockDuringMaintenance, requireRecoveryContact, requireBoundDevice, requirePinVerified, requireDeviceSignature, requireTransactionAuthorisation("withdraw"), async (req, res) => {
  const { bankCode, bankAccountNumber, amount, description, idempotencyKey: clientIdempotencyKey } = req.body;

  if (!bankCode || !bankAccountNumber || !amount || typeof amount !== "number" || amount <= 0) {
    res.status(400).json({ error: "Bank code, account number, and valid amount are required" });
    return;
  }
  if (amount < 100) {
    res.status(400).json({ error: "Minimum withdrawal is ₦100" });
    return;
  }

  const idempotencyKey = resolveIdempotencyKey({ clientKey: clientIdempotencyKey, route: "wallet.withdraw", userId: req.userId });

  try {
    const replay = await findIdempotentReplay(idempotencyKey);
    if (replay) {
      const { statusCode, body } = describeIdempotentReplay(replay, "withdrawal");
      res.status(statusCode).json(body);
      return;
    }

    const account = await getUserAccount(req.userId);
    if (!account) {
      res.status(404).json({ error: "Active account not found" });
      return;
    }

    // CBN tier daily limit check
    const withdrawRule = await enforceRules(req.userId, "withdraw", { amount });
    if (!withdrawRule.allowed) {
      res.status(403).json({ error: withdrawRule.reason, decision: withdrawRule.decision });
      return;
    }

    // Fee engine (Transfers & Payments production build) — external transfers
    // are the only movement type that can carry a fee; CHiUBA→CHiUBA transfer
    // never calls this at all. No active fee_rules row means feeAmount is 0,
    // identical to today's behavior.
    const { feeAmount, ruleId: feeRuleId } = await calculateFee("external_transfer", amount);

    // MM-08: allowed=true but held for a human look before any money moves —
    // distinct from the block above. No debit, no VFD call yet; the
    // transaction sits pending until an admin resolves it via the existing
    // "flag transaction" admin surface (transaction_admin_audit) — a full
    // approve-and-resume workflow is a separate, later piece of work, not
    // built in this pass.
    if (withdrawRule.requiresManualReview) {
      const holdTransactionId = uuidv4();
      const holdReference = `WDR-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      try {
        await insertIdempotentTransaction({
          id: holdTransactionId,
          reference: holdReference,
          transaction_type: "withdrawal", ...customerOrigin(req.userId),
          status: "pending",
          total_amount: amount,
          currency: "NGN",
          idempotency_key: idempotencyKey ?? null,
          initiated_by: req.userId,
          metadata: {
            account_id: account.id,
            bank_code: bankCode,
            bank_account_number: bankAccountNumber,
            description: description ?? null,
            requiresManualReview: true,
            manualReviewReason: withdrawRule.reason,
          },
        });
      } catch (err) {
        if (isNewDeviceCapExceeded(err)) {
          res.status(403).json({ error: err.message, code: "NEW_DEVICE_CAP_EXCEEDED" });
          return;
        }
        if (isDailyLimitExceeded(err)) {          // the database reservation trigger refused this insert: a concurrent request used the remaining daily budget
          res.status(403).json({ error: err.message, code: "DAILY_LIMIT_EXCEEDED" });
          return;
        }
        console.error("[wallet/withdraw] hold tx insert error:", (err as Error).message);
        res.status(500).json({ error: "Failed to create transaction record" });
        return;
      }

      const reviewEvent = await emitEvent({
        eventType: "withdrawal_manual_review_required",
        aggregateId: req.userId,
        aggregateType: "user",
        payload: { transactionId: holdTransactionId, amount, reason: withdrawRule.reason },
        amount,
        transactionId: holdTransactionId,
        initiatedBy: req.userId,
        source: "wallet",
      });
      await recordOutcome({ transactionId: holdTransactionId, eventId: reviewEvent.id, operationType: "withdrawal", product: "daily_utilities", status: "pending_review", amount, happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: withdrawRule.reason });
      ingestSystemEvent({
        event_type:   "withdrawal_manual_review_required",
        source_layer: 5,
        source_table: "transactions",
        entity_type:  "transaction",
        entity_id:    holdTransactionId,
        severity:     "medium",
        metadata:     { amount, reason: withdrawRule.reason, userId: req.userId },
      }).catch(err => console.error("[SYSTEM_INTELLIGENCE] withdrawal_manual_review_required failed:", (err as Error).message));

      res.status(202).json({
        success: true,
        transactionId: holdTransactionId,
        reference: holdReference,
        amount,
        requiresManualReview: true,
        message: withdrawRule.reason,
      });
      return;
    }

    if (account.balance < amount + feeAmount) {
      res.status(400).json({ error: feeAmount > 0 ? `Insufficient funds — this withdrawal has a ₦${feeAmount.toLocaleString()} fee` : "Insufficient funds" });
      return;
    }

    // 1. Name enquiry — verify destination bank account
    const nameEnquiry = await paymentProvider.nameEnquiry(bankAccountNumber, bankCode);
    if (!nameEnquiry.success) {
      res.status(400).json({ error: "Could not verify bank account details" });
      return;
    }

    const transactionId = uuidv4();
    const reference = `WDR-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const narration = description ?? `Withdrawal to ${nameEnquiry.accountName}`;

    // 2. Create transaction record
    let txInsert;
    try {
      txInsert = await insertIdempotentTransaction({
        id: transactionId,
        reference,
        transaction_type: "withdrawal", ...customerOrigin(req.userId),
        status: "pending",
        total_amount: amount,
        currency: "NGN",
        idempotency_key: idempotencyKey ?? null,
        initiated_by: req.userId,
        // The facts recovery needs if the process dies after the debit (the fee to charge on confirmation, the rule it came from, the narration) are written WITH the transaction, before any money moves.
        // They used to exist only in memory, so an interrupted withdrawal could not be completed with its correct fee.
        metadata: {
          account_id: account.id,
          bank_code: bankCode,
          bank_account_number: bankAccountNumber,
          beneficiary_name: nameEnquiry.accountName,
          description: narration,
          feeAmount, feeRuleId, narration,
        },
      });
    } catch (err) {
      if (isNewDeviceCapExceeded(err)) {
        res.status(403).json({ error: err.message, code: "NEW_DEVICE_CAP_EXCEEDED" });
        return;
      }
      if (isDailyLimitExceeded(err)) {          // the database reservation trigger refused this insert: a concurrent request used the remaining daily budget
        res.status(403).json({ error: err.message, code: "DAILY_LIMIT_EXCEEDED" });
        return;
      }
      console.error("[wallet/withdraw] tx insert error:", (err as Error).message);
      res.status(500).json({ error: "Failed to create transaction record" });
      return;
    }
    if (txInsert.isReplay) {
      const { statusCode, body } = describeIdempotentReplay(txInsert.transaction, "withdrawal");
      res.status(statusCode).json(body);
      return;
    }

    // 3. Lock a settlement reserve — funds are committed, unavailable for other outflows
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(); // +2 hours
    const reserveId = await lockSettlementReserve({ purpose: "withdrawal_pending", amount, expiresAt });
    // Record the reserve on the transaction BEFORE the debit, so recovery can release it. Best effort: a reserve expires by itself after 2 hours, so a failed write here is logged, never allowed to stop the withdrawal.
    if (reserveId) {
      const noted = await runChecked(() => supabase.from("transactions").update({ metadata: { account_id: account.id, bank_code: bankCode, bank_account_number: bankAccountNumber, beneficiary_name: nameEnquiry.accountName, description: narration, feeAmount, feeRuleId, narration, reserveId } }).eq("id", transactionId).eq("status", "pending"));
      if (!noted.ok) console.error("[wallet/withdraw] could not record the settlement reserve on the transaction (it expires by itself):", { transactionId, reserveId, error: noted.error });
    }

    // 4. Debit ledger BEFORE calling VFD (prevents double-spend)
    let ledgerResult!: Awaited<ReturnType<typeof debitAccount>>;
    try {
      ledgerResult = await debitAccount({
        accountId: account.id,
        transactionId,
        amount,
        description: narration,
        referenceType: "withdrawal",
        firstMovementGuard: true,   // D-S1-02: a late or replayed first debit on a closed / already-moved transaction is refused by the database
      });
    } catch (ledgerErr) {
      // The debit call threw. The LEDGER decides what happened (see lib/ledgerInspection.ts):
      //   debit entry exists -> the money moved: carry on exactly as if the call had succeeded (send, settle);
      //   none               -> nothing moved: release the reserve and close as failed;
      //   partial / unreadable -> unknown: keep the reserve, leave it pending, flag it; never fail, refund or resend.
      const inspected = await inspectLedgerEntries(transactionId, [{ accountId: account.id, entryType: "debit" }]);
      if (inspected.state === "posted") {
        console.error("[wallet/withdraw] debit call errored but the ledger shows it posted; continuing as debited", { transactionId });
        ledgerResult = { balanceBefore: Number(inspected.entries[0].balance_before), balanceAfter: Number(inspected.entries[0].balance_after) } as typeof ledgerResult;
      } else if (inspected.state === "none") {
        if (reserveId) await releaseSettlementReserve(reserveId, "ledger_debit_failed");
        await supabase.from("transactions").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", transactionId);
        const msg = ledgerErr instanceof Error ? ledgerErr.message : "Ledger error";
        res.status(400).json({ error: msg });
        return;
      } else {
        await flagLedgerStateUnknown({ transactionId, operationType: "withdrawal", amount, accountId: account.id, reason: `withdrawal_debit_state_unknown: ${inspected.detail}` });
        res.status(202).json({
          success: true, status: "processing", transactionId, reference, amount,
          message: "Your withdrawal is being checked. Please do not try again. Check History for the result.",
        });
        return;
      }
    }

    // 5. Execute bank transfer via VFD (attempt-tracked). Three outcomes, never confused (D2): paid, definitely
    // not paid, or UNKNOWN (timeout, dropped connection, 5xx, "pending"). An unknown outcome is NOT a failure:
    // the bank may have paid, so we neither refund nor resend. The debit stands and the payment stays pending
    // until the provider's status check or a verified webhook settles it (lib/outwardPayments.ts).
    const providerOutcome = await callOutwardProvider(transactionId, () =>
      paymentProvider.transfer({ reference, amount, destinationAccountNumber: bankAccountNumber, destinationBankCode: bankCode, narration })
    );
    if (providerOutcome.kind === "unknown") {
      await markOutwardPaymentUnknown({
        transactionId, userId: req.userId, operationType: "withdrawal", amount, reason: providerOutcome.reason,
        providerReference: providerOutcome.providerReference,
        extraMetadata: { reserveId, feeAmount, feeRuleId, narration, account_id: account.id },
      });
      res.status(202).json({
        success: true,
        status: "processing",
        transactionId,
        reference,
        amount,
        message: "Your transfer is being processed. Please do not try again. Check History for the result; if it did not go through your money will be returned.",
      });
      return;
    }
    const vfdResult = providerOutcome.kind === "success"
      ? providerOutcome.result
      : { success: false, reference: null as string | null, providerReference: null as string | null, message: providerOutcome.message };

    if (!vfdResult.success) {
      // VFD failed — write a reversal credit entry (never delete the debit), release the reserve
      if (reserveId) await releaseSettlementReserve(reserveId, "provider_transfer_failed");
      try {
        // W3 Family 1 (OW-92): the reversal row and the credit are ONE database transaction (post_reversal_credit): no "success" reversal row can exist
        // without its ledger entry, a lost answer is retried with the SAME key (never a new one), and a second reversal of this original by any other path
        // is refused (CG043). Any other database refusal is thrown to the catch below (original failed + manual review, recovered from the ledger).
        const reversal = await postReversalCreditResilient({
          accountId: account.id,
          originalId: transactionId,
          userId: req.userId,
          amount,
          key: atomicKeys.outwardReversal(transactionId),
          description: `Reversal: ${narration}`,
          metadata: { originalTransactionId: transactionId, reason: "provider_failure" },
        });
        await supabase.from("transactions").update({ status: "reversed", updated_at: new Date().toISOString() }).eq("id", transactionId);
        if (reversal.kind === "already_reversed") {
          // CG043: another path (recovery, administrator or a legacy reversal) already credited this original. Nothing was posted now; the original is marked reversed above
          // and that path emitted its own events, so none are repeated here.
          console.warn("[wallet/withdraw] reversal skipped: the original already has its credit", { transactionId });
        } else {
        const reversalId = reversal.transactionId;
        const reversedEvent = await emitEvent({
          eventType: "withdrawal_reversed",
          aggregateId: req.userId,
          aggregateType: "user",
          payload: { transactionId, reversalId, amount, reason: "provider_failure" },
          amount,
          transactionId,
          // No initiatedBy — this is a genuinely system-initiated reversal
          // (VFD declined, no human in the loop). Found live while verifying
          // Operational Intelligence's eventId threading: initiatedBy was the
          // literal string "system", but events.initiated_by is a real uuid
          // column — every insert here was silently failing (caught by
          // emitEvent's own error handling, returning { id: null, ... }),
          // meaning this event, its recordOutcome() row, AND its emitSignal()
          // call (which no-ops on a falsy eventId) had never actually fired.
          source: "wallet",
        });
        // Negative signal — VFD failure is recorded as a behavioral event so the pipeline
        // can observe reliability patterns and repeated external failures over time.
        // Stage 3 / Phase 3: A reversal after a provider (VFD) failure. Not member behaviour (settled decision 2), so no behavioural signal is emitted here; the event and outcome are still recorded.
        await recordOutcome({ transactionId, eventId: reversedEvent.id, operationType: "withdrawal", product: "daily_utilities", status: "reversed", amount, happyPath: false, frictionType: "reversal" });
        // No triggerLiquidityEvent here: withdrawal_processed (the float
        // debit) only ever fires on VFD success, below — a failed attempt
        // never debited float in the first place, so firing reversal_credit
        // here would be a phantom credit with no matching debit, silently
        // inflating the float treasury account on every failed withdrawal.
        // Found live during this pass; reversal_credit is reserved for a
        // genuine reversal of a previously-*completed* debit (see admin.ts's
        // generic transaction reversal).
        }
      } catch (reversalErr) {
        console.error("CRITICAL: withdrawal debit succeeded but reversal failed", { transactionId, userId: req.userId, amount, error: reversalErr });
        // Real defect found on re-audit (2026-08-05), approved fix: two
        // issues in this single update. (1) It omitted manualReviewReason
        // from transactions.metadata — recordOutcome below carries it into
        // operational_outcomes, but strandedTransactionRecovery.ts's own
        // scheduled job queries transactions.metadata for exactly this key,
        // so it could never actually find a stranded row this branch
        // produces. (2) A jsonb column update replaces the whole value, not
        // a merge — writing a bare {requiresManualReview:true} object wiped
        // out this transaction's original metadata (account_id, bank_code,
        // bank_account_number), and strandedTransactionRecovery.ts needs
        // account_id to know which account to credit. Both fixed by
        // fetching and spreading the existing metadata first.
        const { data: strandedTx } = await supabase.from("transactions").select("metadata").eq("id", transactionId).maybeSingle();
        await supabase.from("transactions").update({
          status: "failed",
          metadata: { ...(strandedTx?.metadata as Record<string, unknown> ?? {}), requiresManualReview: true, manualReviewReason: "reversal_failed_after_provider_failure" },
        }).eq("id", transactionId);
        // No event exists for this branch — the reversal itself failed, so
        // withdrawal_reversed was never emitted above; eventId stays null.
        await recordOutcome({ transactionId, operationType: "withdrawal", product: "daily_utilities", status: "pending_review", amount, happyPath: false, frictionType: "manual_review", requiresManualReview: true, manualReviewReason: "reversal_failed_after_provider_failure" });
      }
      res.status(502).json({ error: "Bank transfer failed. Your funds have been reversed." });
      return;
    }

    // 6. VFD succeeded — release the reserve (funds left the platform), record and mark complete
    if (reserveId) await releaseSettlementReserve(reserveId, "withdrawal_completed");
    await Promise.all([
      supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId),
      supabase.from("payment_references").insert({
        transaction_id: transactionId,
        provider: paymentProvider.name,
        provider_reference: vfdResult.providerReference,
        status: "success",
        response_payload: { reference: vfdResult.reference, message: vfdResult.message },
      }),
    ]);

    // 7. Fee — a separate transaction from the withdrawal itself (already-
    // provisioned 'fee' transaction type). Only posted once the withdrawal
    // itself is confirmed successful — a fee is never charged for a
    // failed/reversed withdrawal. Routed atomically into chiuba_operating
    // (debit payer + credit operating, one RPC) instead of a one-sided debit
    // — see ledger.ts's chargePlatformFee.
    let feeBalanceAfter = ledgerResult.balanceAfter;
    if (feeAmount > 0) {
      try {
        const operatingAccount = await getChiubaOperatingAccount();
        if (!operatingAccount) throw new Error("chiuba_operating account not found");
        // W3 Family 2 (OW-92): the fee row and its ledger posting are ONE database transaction (post_fee_charge), keyed by the withdrawal (the same key the outward-payment resolver uses, so the
        // two paths can never both charge), retried with the SAME key on a lost answer. A refusal (including the frozen/closed-account guard) leaves NO fee row: no orphan "success" fee.
        const feeResult = await postFeeChargeResilient({
          payerAccountId: account.id,
          operatingAccountId: operatingAccount.id,
          userId: req.userId,
          amount: feeAmount,
          key: atomicKeys.outwardFee(transactionId),
          description: `Transfer fee for ${narration}`,
          metadata: { originalTransactionId: transactionId, feeRuleId, reason: "withdrawal_fee" },
        });
        if (feeResult.balanceAfter !== null) feeBalanceAfter = feeResult.balanceAfter;
      } catch (feeErr) {
        // The withdrawal itself already succeeded and must not be rolled
        // back for a fee-collection failure — log clearly for reconciliation
        // to pick up rather than failing an otherwise-successful withdrawal.
        console.error("[wallet/withdraw] fee charge failed after successful withdrawal", { transactionId, userId: req.userId, feeAmount, error: feeErr });
      }
    }

    const withdrawEvent = await emitEvent({
      eventType: "withdrawal_completed",
      aggregateId: req.userId,
      aggregateType: "user",
      payload: { transactionId, amount, feeAmount, bankCode, bankAccountNumber, balanceBefore: ledgerResult.balanceBefore, balanceAfter: feeBalanceAfter },
      amount,
      transactionId,
      initiatedBy: req.userId,
      source: "wallet",
    });

    await Promise.all([
      recordOutcome({ transactionId, eventId: withdrawEvent.id, operationType: "withdrawal", product: "daily_utilities", status: "success", amount }),
      emitSignal({ userId: req.userId, eventId: withdrawEvent.id, eventType: "withdrawal_completed", ruleId: RULES.WITHDRAWAL_SUCCESS, signalCore: "engagement", rawSignal: 0.2, signalDirection: "positive", intentClass: "good_intent", productType: "daily_utilities", transactionId }),
    ]);

    triggerLiquidityEvent({ eventType: "withdrawal_processed", amount, referenceId: transactionId, referenceType: "transaction" });

    res.status(201).json({
      success: true,
      transactionId,
      reference,
      amount,
      feeAmount,
      beneficiaryName: nameEnquiry.accountName,
      newBalance: feeBalanceAfter,
      message: feeAmount > 0 ? `Withdrawal successful — ₦${feeAmount.toLocaleString()} fee applied` : "Withdrawal successful",
    });
  } catch (err: unknown) {
    respondWithSafeProviderError(req, res, err, "withdraw", { genericMessage: "Your withdrawal could not be completed. Please check your transaction history before trying again." });
  }
});

// ─── POST /wallet/verify-account ─────────────────────────────────────────────
// Resolve a Nigerian bank account number to account name
// Body: { bankCode, accountNumber }
router.post("/verify-account", requireBoundDevice, async (req, res) => {
  const { bankCode, accountNumber } = req.body;
  if (!bankCode || !accountNumber) {
    res.status(400).json({ error: "Bank code and account number are required" });
    return;
  }
  try {
    const result = await paymentProvider.nameEnquiry(accountNumber, bankCode);
    if (!result.success) {
      res.status(400).json({ error: "Could not resolve account details" });
      return;
    }
    res.json({ success: true, accountName: result.accountName, accountNumber, bankCode });
  } catch (err: unknown) {
    respondWithSafeProviderError(req, res, err, "verify_account");
  }
});

export default router;
