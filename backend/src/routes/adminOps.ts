import { Router } from "express";
import { newAuditKey, auditBestEffort } from "../lib/auditReliable";
import { recordSensitiveView, flagViewAudit, VIEW_REFUSED } from "../lib/viewAudit";
import { supabase } from "../lib/supabase";
import { buildOpsOverview, loadProviderCalls } from "../lib/opsOverview";
import { isUuid, sanitizeSearchTerm, clampInt, parseAmount, parseDateBound } from "../lib/opsSearch";
import { getOpenMismatches, getRecentRuns } from "../lib/reconciliation";
import { getCurrentHealth, getActiveReserves, getPendingForecasts, getTreasuryAccounts, getRecentLiquidityEvents } from "../lib/treasury";
import { paymentProvider } from "../lib/payments";
import { hasPermission, grantsWildcard } from "../lib/security";
import { tierAIntent } from "../middleware/auditIntent";
import { environmentSummary } from "../lib/environmentIsolation";
import { buildInfo } from "../lib/buildInfo";
import { getCategory, getExecutive, getGroupEconomics, listInputs, clearBusinessCache, CATEGORIES, type CategoryKey } from "../lib/businessMetrics";
import { isPeriod, PERIODS, type Period } from "../lib/businessMath";
import { listPendingApprovals, approvalThreshold, APPROVAL_TTL_MS } from "../lib/adminApprovals";
import { getSchedulerStatus } from "../lib/scheduler";
import { assessJob, cronIntervalMinutes } from "../lib/opsOverview";
import { summariseCalls, judgeProvider } from "../lib/providerHealth";
import { getSuspenseAccount, getChiubaOperatingAccount, getMfbMirrorAccount } from "../lib/platformAccounts";
import { buildUserIntelligenceView, buildGroupIntelligenceView, identityRecordBlock } from "../lib/intelligenceEvidenceView";
import { listUncollectedOutwardFees, writeOffUncollectedFee, listUnresolvedOutwardPayments, resolveOutwardPaymentByOperator, attachOperatorEvidence, resolveWithOperatorEvidence } from "../lib/outwardPayments";
import { AuditUnavailableError } from "../lib/audit";

// Operational Dashboard read APIs (Command Center and the investigation views).
// Mounted at /admin/ops, so the admin guard in index.ts (authMiddleware +
// requireAdmin + adminLimiter, applied to every /admin path) covers every route.
// These routes only READ. Anything that changes money or state stays on the
// existing, permissioned routes in admin.ts.

const router = Router();

const fail = (res: import("express").Response, err: unknown, fallback: string) =>
  res.status(500).json({ error: err instanceof Error ? err.message : fallback });

// GET /admin/ops/me — who am I and what may I do. The dashboard uses this to
// hide actions the admin cannot perform; the server still enforces every one.
router.get("/me", (req, res) => {
  const perms = req.adminRole?.permissions ?? {};
  res.json({ success: true, environment: environmentSummary(), version: buildInfo().gitSha, userId: req.userId, role: req.adminRole?.name ?? null, superAdmin: grantsWildcard(perms), permissions: Object.keys(perms).filter((k) => perms[k] === true) });
});

router.get("/overview", async (_req, res) => {
  try {
    res.json({ success: true, ...(await buildOpsOverview()) });
  } catch (err: unknown) {
    fail(res, err, "Failed to build overview");
  }
});

// ── Money operations ────────────────────────────────────────────────────────

const TX_COLUMNS = "id, transaction_type, status, total_amount, currency, reference, idempotency_key, initiated_by, settlement_batch_id, metadata, created_at, updated_at";

// GET /admin/ops/transactions — search across all transactions.
//   q           transaction id, reference, or idempotency key (exact id; partial reference)
//   type,status exact filters
//   user        user id, or part of a name / phone number
//   min,max     amount range (naira)
//   from,to     YYYY-MM-DD (Africa/Lagos day) or ISO timestamp
//   page,limit  limit max 100
router.get("/transactions", async (req, res) => {
  const q = sanitizeSearchTerm(req.query.q);
  const type = sanitizeSearchTerm(req.query.type, 32);
  const status = sanitizeSearchTerm(req.query.status, 32);
  const userTerm = sanitizeSearchTerm(req.query.user);
  const min = parseAmount(req.query.min);
  const max = parseAmount(req.query.max);
  const from = parseDateBound(req.query.from, false);
  const to = parseDateBound(req.query.to, true);
  const page = clampInt(req.query.page, 1, 1, 100000);
  const limit = clampInt(req.query.limit, 25, 1, 100);
  const providerRef = sanitizeSearchTerm(req.query.providerRef, 80);
  const accountId = sanitizeSearchTerm(req.query.account, 64);

  try {
    // Investigation filters that work at ANY age: the provider's reference (as recorded on the payment reference or in the transaction) and the wallet account that moved.
    let idFilter: string[] | null = null;
    if (providerRef) {
      const [byRef, byMeta] = await Promise.all([
        supabase.from("payment_references").select("transaction_id").eq("provider_reference", providerRef).limit(100),
        supabase.from("transactions").select("id").eq("metadata->>providerReference", providerRef).limit(100),
      ]);
      idFilter = [...new Set([...(byRef.data ?? []).map((r) => r.transaction_id as string), ...(byMeta.data ?? []).map((r) => r.id as string)])];
      if (idFilter.length === 0) { res.json({ success: true, transactions: [], total: 0, page, limit, note: "No transaction carries that provider reference." }); return; }
    }
    if (accountId) {
      if (!isUuid(accountId)) { res.status(400).json({ error: "account must be an account id (UUID)" }); return; }
      const { data: led } = await supabase.from("ledger_entries").select("transaction_id").eq("account_id", accountId).order("created_at", { ascending: false }).limit(500);
      const ids = [...new Set((led ?? []).map((r) => r.transaction_id as string))];
      idFilter = idFilter ? idFilter.filter((i) => ids.includes(i)) : ids;
      if (idFilter.length === 0) { res.json({ success: true, transactions: [], total: 0, page, limit, note: "No ledger movement on that account matches." }); return; }
    }
    let userIds: string[] | null = null;
    if (userTerm) {
      if (isUuid(userTerm)) userIds = [userTerm];
      else {
        const { data } = await supabase.from("profiles").select("user_id").or(`full_name.ilike.%${userTerm}%,phone_number.ilike.%${userTerm}%`).limit(50);
        userIds = (data ?? []).map((p) => p.user_id as string);
        if (userIds.length === 0) { res.json({ success: true, transactions: [], total: 0, page, limit, note: "No user matches that name or phone number." }); return; }
      }
    }

    let query = supabase.from("transactions").select(TX_COLUMNS, { count: "exact" }).order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * limit, page * limit - 1);
    if (q) query = isUuid(q) ? query.or(`id.eq.${q},reference.eq.${q},idempotency_key.eq.${q}`) : query.or(`reference.ilike.%${q}%,idempotency_key.ilike.%${q}%`);
    if (type) query = query.eq("transaction_type", type);
    if (status) query = query.eq("status", status);
    if (userIds) query = query.in("initiated_by", userIds);
    if (idFilter) query = query.in("id", idFilter);
    if (min !== null) query = query.gte("total_amount", min);
    if (max !== null) query = query.lte("total_amount", max);
    if (from) query = query.gte("created_at", from);
    if (to) query = query.lte("created_at", to);

    const { data, count, error } = await query;
    if (error) throw error;

    const initiators = [...new Set((data ?? []).map((t) => t.initiated_by).filter(Boolean))] as string[];
    const names: Record<string, { full_name: string | null; phone_number: string | null }> = {};
    if (initiators.length > 0) {
      const { data: profiles } = await supabase.from("profiles").select("user_id, full_name, phone_number").in("user_id", initiators);
      for (const p of profiles ?? []) names[p.user_id as string] = { full_name: p.full_name as string | null, phone_number: p.phone_number as string | null };
    }
    res.json({
      success: true, total: count ?? 0, page, limit,
      transactions: (data ?? []).map((t) => ({ ...t, initiator: t.initiated_by ? names[t.initiated_by as string] ?? null : null })),
    });
  } catch (err: unknown) {
    fail(res, err, "Failed to search transactions");
  }
});

// GET /admin/ops/transactions/:id/trace — one transaction with everything
// needed to follow the money: who, which accounts moved and by how much, every
// provider attempt, reconciliation state, related fee/reversal transactions,
// and admin actions taken on it.
router.get("/transactions/:id/trace", async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id)) { res.status(400).json({ error: "Transaction id must be a UUID" }); return; }
  try {
    const { data: tx, error } = await supabase.from("transactions").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!tx) { res.status(404).json({ error: "Transaction not found" }); return; }

    const [ledger, attempts, reversal, adminAudit, paymentRef, settlement, relatedByOriginal, relatedFeeReversal, originalTx, initiator, signals] = await Promise.all([
      supabase.from("ledger_entries").select("*").eq("transaction_id", id).order("created_at", { ascending: true }),
      supabase.from("transaction_attempts").select("*").eq("transaction_id", id).order("created_at", { ascending: true }),
      supabase.from("transaction_reversals").select("*").eq("transaction_id", id).maybeSingle(),
      supabase.from("transaction_admin_audit").select("*").eq("transaction_id", id).order("created_at", { ascending: false }),
      supabase.from("payment_references").select("*").eq("transaction_id", id).maybeSingle(),
      supabase.from("settlement_states").select("*").eq("transaction_id", id).maybeSingle(),
      supabase.from("transactions").select(TX_COLUMNS).contains("metadata", { originalTransactionId: id }).order("created_at", { ascending: true }).limit(50),
      supabase.from("transactions").select(TX_COLUMNS).contains("metadata", { original_transaction_id: id }).order("created_at", { ascending: true }).limit(50),
      (tx.metadata as Record<string, unknown> | null)?.originalTransactionId
        ? supabase.from("transactions").select(TX_COLUMNS).eq("id", String((tx.metadata as Record<string, unknown>).originalTransactionId)).maybeSingle()
        : Promise.resolve({ data: null }),
      tx.initiated_by ? supabase.from("profiles").select("user_id, full_name, phone_number, kyc_tier, account_status").eq("user_id", tx.initiated_by).maybeSingle() : Promise.resolve({ data: null }),
      supabase.from("admin_actions").select("id, actor_id, action_type, reason, created_at").eq("target_entity_id", id).order("created_at", { ascending: false }).limit(50),
    ]);

    const entries = ledger.data ?? [];
    const accountIds = [...new Set(entries.map((e) => e.account_id as string))];
    const accountMap: Record<string, unknown> = {};
    if (accountIds.length > 0) {
      const { data: accts } = await supabase.from("accounts").select("id, account_type, owner_type, owner_id, account_number, balance, account_status").in("id", accountIds);
      for (const a of accts ?? []) accountMap[a.id as string] = a;
    }
    const debit = entries.filter((e) => e.entry_type === "debit").reduce((s, e) => s + Number(e.amount ?? 0), 0);
    const credit = entries.filter((e) => e.entry_type === "credit").reduce((s, e) => s + Number(e.amount ?? 0), 0);

    res.json({
      success: true,
      transaction: tx,
      initiator: initiator.data,
      ledger: {
        entries: entries.map((e) => ({ ...e, account: accountMap[e.account_id as string] ?? null })),
        totalDebits: debit, totalCredits: credit,
        balanced: entries.length > 0 ? debit === credit : null,   // null = no ledger entries at all
      },
      attempts: attempts.data ?? [],
      reversal: reversal.data ?? null,
      paymentReference: paymentRef.data ?? null,
      settlementState: settlement.data ?? null,
      related: {
        original: originalTx.data ?? null,
        children: [...(relatedByOriginal.data ?? []), ...(relatedFeeReversal.data ?? [])],
      },
      adminAudit: adminAudit.data ?? [],
      adminActions: signals.data ?? [],
    });
  } catch (err: unknown) {
    fail(res, err, "Failed to trace transaction");
  }
});

// GET /admin/ops/accounts/:accountId — an account and a page of its ledger
// entries, newest first. Use /admin/ledger/:accountId/verify-chain to verify
// the hash chain.
router.get("/accounts/:accountId", async (req, res) => {
  const { accountId } = req.params;
  if (!isUuid(accountId)) { res.status(400).json({ error: "Account id must be a UUID" }); return; }
  const page = clampInt(req.query.page, 1, 1, 100000);
  const limit = clampInt(req.query.limit, 50, 1, 200);
  try {
    const { data: account } = await supabase.from("accounts").select("id, account_type, owner_type, owner_id, account_number, balance, account_status, currency, created_at").eq("id", accountId).maybeSingle();
    if (!account) { res.status(404).json({ error: "Account not found" }); return; }
    const { data: entries, count, error } = await supabase.from("ledger_entries")
      .select("id, transaction_id, entry_type, amount, balance_before, balance_after, description, created_at", { count: "exact" })
      .eq("account_id", accountId).order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * limit, page * limit - 1);
    if (error) throw error;
    let owner: unknown = null;
    if (account.owner_type === "user" && account.owner_id) {
      const { data } = await supabase.from("profiles").select("user_id, full_name, phone_number").eq("user_id", account.owner_id).maybeSingle();
      owner = data;
    }
    res.json({ success: true, account, owner, entries: entries ?? [], total: count ?? 0, page, limit });
  } catch (err: unknown) {
    fail(res, err, "Failed to load account");
  }
});

// GET /admin/ops/platform-accounts — CHiUBA's own ledger accounts.
router.get("/platform-accounts", async (_req, res) => {
  try {
    const [suspense, operating, mirror] = await Promise.all([getSuspenseAccount(), getChiubaOperatingAccount(), getMfbMirrorAccount()]);
    res.json({
      success: true,
      accounts: [
        { role: "suspense", label: "Suspense (unmatched inbound money)", account: suspense },
        { role: "chiuba_operating", label: "CHiUBA operating (fee revenue, platform expenses)", account: operating },
        { role: "mfb_mirror", label: "MFB mirror (external cash movement)", account: mirror },
      ],
    });
  } catch (err: unknown) {
    fail(res, err, "Failed to load platform accounts");
  }
});

// GET /admin/ops/people-lookup?ids=a,b,c — names and phone numbers for a list
// of user ids (max 100), so queue pages can show people instead of raw ids.
router.get("/people-lookup", async (req, res) => {
  const ids = String(req.query.ids ?? "").split(",").map((x) => x.trim()).filter(isUuid).slice(0, 100);
  if (ids.length === 0) { res.json({ success: true, people: {} }); return; }
  try {
    const { data, error } = await supabase.from("profiles").select("user_id, full_name, phone_number, kyc_tier, account_status").in("user_id", ids);
    if (error) throw error;
    res.json({ success: true, people: Object.fromEntries((data ?? []).map((p) => [p.user_id, p])) });
  } catch (err: unknown) {
    fail(res, err, "Failed to look up people");
  }
});

// ── People: one user, everything we know ────────────────────────────────────

// GET /admin/ops/people/:userId — a user's profile, wallet, recent transactions,
// trust (live record and history), Financial Identity (current, history,
// evidence, traits), behaviour, capacity, risk, group memberships and admin
// history. It only reads the existing authoritative tables; it computes no
// score of its own. AML case detail is included only for admins who hold
// manage_aml_cases (tipping-off protection).
router.get("/people/:userId", async (req, res) => {
  const { userId } = req.params;
  if (!isUuid(userId)) { res.status(400).json({ error: "User id must be a UUID" }); return; }
  try {
    const q = (p: PromiseLike<{ data: unknown; error: unknown }>) => p as PromiseLike<{ data: any; error: unknown }>;
    const [
      profile, wallets, kyc, adminState, recentTx, txCount,
      trust, trustHistory, identity, identityHistory, evidence, traits, snapshots,
      behavioral, capacity, risk, fraud, memberships, efDebts, adminActions, disputes,
    ] = await Promise.all([
      q(supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle()),
      q(supabase.from("accounts").select("id, account_type, account_number, balance, account_status").eq("owner_id", userId)),
      q(supabase.from("kyc_profiles").select("kyc_tier, kyc_status, submitted_at, approved_at, rejected_at, rejection_reason").eq("user_id", userId).maybeSingle()),
      q(supabase.from("user_admin_state").select("status, freeze_reason, updated_at, updated_by").eq("user_id", userId).maybeSingle()),
      q(supabase.from("transactions").select("id, transaction_type, status, total_amount, reference, created_at").eq("initiated_by", userId).order("created_at", { ascending: false }).limit(15)),
      q(supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", userId)),
      q(supabase.from("trust_engine").select("chiuba_trust_score, trust_band, risk_state, display_score, display_band, confidence_band, score_trend, score_delta, maturity_stage, is_cold_start, in_recovery_mode, severe_violation, total_circles_completed, behavioral_score, capacity_score, computed_at, updated_at").eq("user_id", userId).eq("window_type", "30_day").maybeSingle()),
      q(supabase.from("trust_engine_history").select("chiuba_trust_score, trust_band, score_delta, valid_to, change_reason").eq("user_id", userId).eq("window_type", "30_day").order("valid_to", { ascending: false }).limit(30)),
      q(supabase.from("financial_identities").select("*").eq("user_id", userId).maybeSingle()),
      q(supabase.from("financial_identity_history").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(20)),
      q(supabase.from("financial_identity_evidence").select("*").eq("user_id", userId).order("recorded_at", { ascending: false }).limit(30)),
      q(supabase.from("financial_identity_traits").select("trait_name, trait_value, confidence").eq("user_id", userId)),
      q(supabase.from("financial_identity_snapshots").select("snapshot_date, identity_class, trust_score, trajectory").eq("user_id", userId).order("snapshot_date", { ascending: false }).limit(30)),
      q(supabase.from("behavioral_metrics").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle()),
      q(supabase.from("capacity_metrics").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle()),
      q(supabase.from("risk_profiles").select("overall_risk, risk_state, behavior_risk, identity_risk").eq("user_id", userId).maybeSingle()),
      q(supabase.from("fraud_flags").select("id, flag_type, severity, status, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(20)),
      q(supabase.from("group_members").select("group_id, role, status, joined_at, total_contributions_made, total_contributions_missed, total_amount_contributed, consecutive_on_time, groups(name, status, contribution_amount, contribution_frequency)").eq("user_id", userId).order("joined_at", { ascending: false }).limit(30)),
      q(supabase.from("group_emergency_fund_debts").select("*").eq("user_id", userId).limit(20)),
      q(supabase.from("admin_actions").select("id, actor_id, action_type, reason, created_at").eq("target_entity_id", userId).order("created_at", { ascending: false }).limit(30)),
      q(supabase.from("disputes").select("id, status, priority, description, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(10)),
    ]);
    if (!profile.data) { res.status(404).json({ error: "User not found" }); return; }
    // Stage 3B R4 (FD-04): the explainable four-part record is the PRIMARY identity view; the legacy composite below it is preserved unchanged and keeps its notice.
    const identityRecord = await identityRecordBlock(userId);

    let aml: unknown = { restricted: true };
    if (hasPermission(req.adminRole, "manage_aml_cases")) {
      const { data } = await supabase.from("aml_cases").select("id, case_status, priority, reason, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(10);
      aml = data ?? [];
    }
    const wallet = (wallets.data ?? []).find((w: any) => w.account_type === "user_main") ?? null;
    const view = await recordSensitiveView({ actorId: req.userId, actionType: "view_customer_overview", targetEntityType: "user", targetEntityId: userId });
    if (view === "lost") { res.status(503).json(VIEW_REFUSED); return; }
    if (view !== "recorded" && Array.isArray(aml)) aml = { withheld: true, reason: VIEW_REFUSED.error };      // cases are never shown unlogged; the rest is flagged as unaudited
    res.json({
      ...flagViewAudit(view),
      success: true,
      profile: profile.data, wallet, accounts: wallets.data ?? [], kyc: kyc.data, adminState: adminState.data,
      transactions: { recent: recentTx.data ?? [], total: txCount ? (txCount as any).count ?? null : null },
      trust: { current: trust.data, history: trustHistory.data ?? [], scale: "0-1" },
      financialIdentityRecord: identityRecord,
      financialIdentityPresentation: { primary: "financialIdentityRecord", legacy: "financialIdentity", note: "Show the four-part record first (verified facts, observed behaviour, calculated assessments, unknown). The legacy composite is kept for history and compatibility and is labelled legacy." },
      financialIdentityNotice: "reputation_strength and identity_class are the LEGACY composite: they read a missing capacity, behaviour or group input as 0, so the class can move on missing data alone. The authoritative design is the four-part record (verified facts, observed behaviour, calculated assessments, unknown) at /admin/ops/people/:userId/intelligence. The legacy values are unchanged and are not used by any decision or shown to members.",
      financialIdentity: { current: identity.data, history: identityHistory.data ?? [], evidence: evidence.data ?? [], traits: traits.data ?? [], snapshots: snapshots.data ?? [] },
      behaviour: behavioral.data, capacity: capacity.data, risk: risk.data,
      fraudFlags: fraud.data ?? [], aml, disputes: disputes.data ?? [],
      groups: memberships.data ?? [], emergencyFundDebts: efDebts.data ?? [],
      adminActions: adminActions.data ?? [],
    });
  } catch (err: unknown) {
    fail(res, err, "Failed to load user");
  }
});

// GET /admin/ops/people/:userId/intelligence - the Stage 3 calculated evidence for one user (lifetime completed cycles, post-payout obligation performance, capital
// dwell, exposure, the four-part Financial Identity record). Read-only; every block reports "unavailable" with a reason rather than an empty value.
router.get("/people/:userId/intelligence", async (req, res) => {
  const { userId } = req.params;
  if (!isUuid(userId)) { res.status(400).json({ error: "User id must be a UUID" }); return; }
  try { res.json({ success: true, ...(await buildUserIntelligenceView(userId)) }); } catch (err: unknown) { fail(res, err, "Failed to build the intelligence view"); }
});

// GET /admin/ops/groups/:groupId/intelligence - a group's lifetime completed cycles, collective obligation health and descriptive evidence. Read-only.
router.get("/groups/:groupId/intelligence", async (req, res) => {
  const groupId = String(req.params.groupId);
  if (!isUuid(groupId)) { res.status(400).json({ error: "Group id must be a UUID" }); return; }
  try { res.json({ success: true, ...(await buildGroupIntelligenceView(groupId)) }); } catch (err: unknown) { fail(res, err, "Failed to build the group intelligence view"); }
});

// ── Business intelligence ───────────────────────────────────────────────────

const periodOf = (v: unknown): Period => (isPeriod(v) ? v : "month");
const categoryKeys = new Set<string>(CATEGORIES.map((c) => c.key));

// GET /admin/ops/business/executive?period= — the few numbers that answer the five leadership questions.
router.get("/business/executive", async (req, res) => {
  try {
    res.json({ success: true, periods: PERIODS, categories: CATEGORIES, ...(await getExecutive(periodOf(req.query.period), { canSeeAml: hasPermission(req.adminRole, "manage_aml_cases") })) });
  } catch (err: unknown) { fail(res, err, "Failed to build the executive view"); }
});

// GET /admin/ops/business/category/:key?period= — every metric in one category, with definition, source and status.
router.get("/business/category/:key", async (req, res) => {
  const key = String(req.params.key);
  if (!categoryKeys.has(key)) { res.status(404).json({ error: "Unknown category" }); return; }
  try {
    res.json({ success: true, ...(await getCategory(key as CategoryKey, periodOf(req.query.period), { canSeeAml: hasPermission(req.adminRole, "manage_aml_cases") })) });
  } catch (err: unknown) { fail(res, err, "Failed to build the category"); }
});

// GET /admin/ops/business/series?days= — daily TPV, transactions, gross revenue and new users for charts (Africa/Lagos days).
router.get("/business/series", async (req, res) => {
  const days = clampInt(req.query.days, 30, 7, 120);
  try {
    const to = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
    const from = new Date(Date.now() + 3_600_000 - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const { data, error } = await (supabase as any).rpc("ops_daily_series", { p_from_date: from, p_to_date: to });
    if (error) throw new Error(error.message);
    res.json({ success: true, days, series: data });
  } catch (err: unknown) { fail(res, err, "Failed to build the series"); }
});

// GET /admin/ops/business/groups/:groupId — one group from members to profitability.
router.get("/business/groups/:groupId", async (req, res) => {
  const groupId = String(req.params.groupId);
  if (!isUuid(groupId)) { res.status(400).json({ error: "Group id must be a UUID" }); return; }
  try {
    const result = await getGroupEconomics(groupId);
    if (!result) { res.status(404).json({ error: "Group not found" }); return; }
    res.json({ success: true, ...result });
  } catch (err: unknown) { fail(res, err, "Failed to load the group"); }
});

// ── Business inputs: figures only a person can supply ───────────────────────
// GET shows what has been entered. Writes need manage_finance_inputs and are audited.

router.get("/business/inputs", async (_req, res) => {
  try { res.json({ success: true, ...(await listInputs()) }); } catch (err: unknown) { fail(res, err, "Failed to load inputs"); }
});

const money = (v: unknown, opts: { min?: number; max?: number; required?: boolean } = {}): number | null | "invalid" => {
  if (v === undefined || v === null || v === "") return opts.required ? "invalid" : null;
  const n = Number(String(v).replace(/[,₦\s]/g, ""));
  if (!Number.isFinite(n) || n < (opts.min ?? 0) || n > (opts.max ?? 1e13)) return "invalid";
  return n;
};
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

async function writeInput(req: import("express").Request, res: import("express").Response, table: string, action: string, row: Record<string, unknown>, opts: { upsertOn?: string } = {}) {
  const q = opts.upsertOn ? supabase.from(table).upsert(row, { onConflict: opts.upsertOn }) : supabase.from(table).insert(row);
  const { data, error } = await q.select("*").single();
  if (error) {
    const missing = /does not exist|schema cache|relation/i.test(error.message);
    res.status(missing ? 503 : 400).json({ error: missing ? "The business-input tables are not set up in this database yet (migration 20261009150000)." : error.message });
    return;
  }
  await auditBestEffort({ key: newAuditKey(),  actorId: req.userId, actionType: action, targetEntityType: table, targetEntityId: (data as any).id, afterState: row, reason: typeof req.body?.notes === "string" ? req.body.notes : undefined });
  clearBusinessCache();
  res.json({ success: true, row: data });
}
const needFinance = (req: import("express").Request, res: import("express").Response) => {
  if (hasPermission(req.adminRole, "manage_finance_inputs")) return true;
  res.status(403).json({ error: "Missing permission: manage_finance_inputs" });
  return false;
};

router.post("/business/inputs/company-financials", async (req, res) => {
  if (!needFinance(req, res)) return;
  const b = req.body ?? {};
  const month = typeof b.month === "string" && /^\d{4}-\d{2}$/.test(b.month) ? b.month + "-01" : null;
  const cash = money(b.cashBalance, { min: -1e13 }), opex = money(b.operatingExpenses), fr = money(b.forecastRevenue), fe = money(b.forecastExpenses);
  if (!month || [cash, opex, fr, fe].includes("invalid")) { res.status(400).json({ error: "month (YYYY-MM) is required; money fields must be numbers, expenses and forecasts not negative" }); return; }
  if (cash === null && opex === null && fr === null && fe === null) { res.status(400).json({ error: "Enter at least one figure" }); return; }
  await writeInput(req, res, "company_financials", "enter_company_financials", { month, cash_balance: cash, operating_expenses: opex, forecast_revenue: fr, forecast_expenses: fe, notes: b.notes ?? null, entered_by: req.userId, updated_at: new Date().toISOString() }, { upsertOn: "month" });
});

router.post("/business/inputs/marketing-spend", async (req, res) => {
  if (!needFinance(req, res)) return;
  const b = req.body ?? {};
  const amount = money(b.amount, { required: true });
  if (!isDate(b.periodStart) || !isDate(b.periodEnd) || b.periodEnd < b.periodStart || amount === "invalid") { res.status(400).json({ error: "periodStart and periodEnd (YYYY-MM-DD, end not before start) and a non-negative amount are required" }); return; }
  await writeInput(req, res, "marketing_spend", "enter_marketing_spend", { period_start: b.periodStart, period_end: b.periodEnd, channel: sanitizeSearchTerm(b.channel, 40) || "all", amount, notes: b.notes ?? null, entered_by: req.userId });
});

router.post("/business/inputs/provider-cost-rates", async (req, res) => {
  if (!needFinance(req, res)) return;
  const b = req.body ?? {};
  const fixed = money(b.fixedFee ?? 0, { min: -100000, max: 100000 }), pct = money(b.percentFee ?? 0, { min: -100, max: 100 });
  const type = sanitizeSearchTerm(b.transactionType, 40);
  if (!type || fixed === "invalid" || pct === "invalid" || fixed === null || pct === null || (b.effectiveFrom !== undefined && !isDate(b.effectiveFrom))) { res.status(400).json({ error: "transactionType is required; fixedFee (±100,000) and percentFee (±100) must be numbers; effectiveFrom must be YYYY-MM-DD" }); return; }
  await writeInput(req, res, "provider_cost_rates", "enter_provider_cost_rate", { provider: "vfd", transaction_type: type, fixed_fee: fixed, percent_fee: pct, effective_from: b.effectiveFrom ?? new Date().toISOString().slice(0, 10), notes: b.notes ?? null, entered_by: req.userId });
});

// ── Approvals (maker-checker) ───────────────────────────────────────────────

// GET /admin/ops/approvals — large reversals / suspense refunds waiting for a
// second admin. The threshold and the admin's own requests are included so the
// page can say why an item is waiting and who may decide it.
router.get("/approvals", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) { res.status(403).json({ error: "Missing permission: reverse_transactions" }); return; }
  try {
    const pending = await listPendingApprovals();
    const ids = [...new Set(pending.map((p) => p.requestedBy))];
    const names: Record<string, string | null> = {};
    if (ids.length > 0) {
      const { data } = await supabase.from("profiles").select("user_id, full_name").in("user_id", ids);
      for (const p of data ?? []) names[p.user_id as string] = p.full_name as string | null;
    }
    res.json({
      success: true, thresholdNgn: approvalThreshold(), enabled: approvalThreshold() > 0, me: req.userId,
      pending: pending.map((p) => ({ ...p, requestedByName: names[p.requestedBy] ?? null, canDecide: p.requestedBy !== req.userId })),
    });
  } catch (err: unknown) {
    fail(res, err, "Failed to load approvals");
  }
});

async function decideApproval(req: import("express").Request, res: import("express").Response, decision: "approve" | "reject") {
  if (!hasPermission(req.adminRole, "reverse_transactions")) { res.status(403).json({ error: "Missing permission: reverse_transactions" }); return; }
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!reason) { res.status(400).json({ error: "A reason is required" }); return; }
  const requestId = String(req.params.requestId);
  if (!isUuid(requestId)) { res.status(400).json({ error: "Request id must be a UUID" }); return; }
  try {
    const { data: request } = await supabase.from("admin_actions").select("id, actor_id, target_entity_type, target_entity_id, created_at, metadata").eq("id", requestId).eq("action_type", "approval_requested").maybeSingle();
    if (!request) { res.status(404).json({ error: "Approval request not found" }); return; }
    if (request.actor_id === req.userId) { res.status(403).json({ error: "You cannot decide your own request. Another admin must." }); return; }
    if (Date.now() - new Date(request.created_at as string).getTime() > APPROVAL_TTL_MS) { res.status(410).json({ error: "This request has expired. Ask the requester to repeat the action." }); return; }
    const { data: decided } = await supabase.from("admin_actions").select("id").in("action_type", ["approval_granted", "approval_rejected", "approval_consumed"]).contains("metadata", { requestId }).limit(1);
    if (decided && decided.length > 0) { res.status(409).json({ error: "This request has already been decided." }); return; }
    const meta = (request.metadata ?? {}) as Record<string, unknown>;
    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: decision === "approve" ? "approval_granted" : "approval_rejected",
      targetEntityType: request.target_entity_type as string, targetEntityId: request.target_entity_id as string, reason,
      metadata: { action: meta.action, amount: meta.amount, requestId, requestedBy: request.actor_id },
    });
    res.json({ success: true, decision });
  } catch (err: unknown) {
    fail(res, err, "Failed to record decision");
  }
}
// decideApproval handles its own failures, but a promise dropped with `void` would end the process if anything outside its try ever threw:
// pass any rejection to the error handler instead.
router.post("/approvals/:requestId/approve", tierAIntent("approval_approve", { targetType: "approval_request" }), (req, res, next) => { decideApproval(req, res, "approve").catch(next); });
router.post("/approvals/:requestId/reject", tierAIntent("approval_reject", { targetType: "approval_request" }), (req, res, next) => { decideApproval(req, res, "reject").catch(next); });

// ── Provider & infrastructure ───────────────────────────────────────────────

const WINDOW_HOURS = 24;

// GET /admin/ops/provider-health — outbound call outcomes and latency (from
// CHiUBA's own call records), inbound webhook activity, and provider-routed
// transactions still pending. Mock-mode traffic is never reported as healthy.
router.get("/provider-health", async (_req, res) => {
  try {
    const mode = paymentProvider.isMockMode() ? "mock" : "live";
    const since = new Date(Date.now() - WINDOW_HOURS * 3_600_000).toISOString();
    const countAction = async (action: string) => {
      const { count } = await supabase.from("audit_logs").select("id", { count: "exact", head: true }).eq("action", action).gte("created_at", since);
      return count ?? 0;
    };
    const lastAction = async (action: string) => {
      const { data } = await supabase.from("audit_logs").select("created_at").eq("action", action).order("created_at", { ascending: false }).limit(1).maybeSingle();
      return (data?.created_at as string) ?? null;
    };

    const { calls, capped } = await loadProviderCalls(mode, WINDOW_HOURS);
    const summary = summariseCalls(calls);
    const [received, conflicts, creditFailed, stagingFailed, lastReceived, sigFail] = await Promise.all([
      countAction("provider_webhook_received"), countAction("provider_webhook_status_conflict"), countAction("provider_webhook_credit_failed"), countAction("inbound_credit_staging_failed"),
      lastAction("provider_webhook_received"),
      supabase.from("system_events_aggregated").select("id", { count: "exact", head: true }).eq("event_type", "webhook_signature_verification_failed").gte("created_at", since),
    ]);
    const cutoff = new Date(Date.now() - 30 * 60_000).toISOString();
    const { count: pendingOld } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("status", "pending").in("transaction_type", ["withdrawal", "airtime", "data", "bill", "transfer"]).lt("created_at", cutoff);
    const { count: pendingRefs } = await supabase.from("payment_references").select("id", { count: "exact", head: true }).eq("status", "pending");
    const { count: callTotalAnyMode } = await supabase.from("audit_logs").select("id", { count: "exact", head: true }).eq("action", "provider_call");

    res.json({
      success: true, provider: paymentProvider.name, mode, windowHours: WINDOW_HOURS,
      verdict: judgeProvider(summary, mode, WINDOW_HOURS),
      calls: { ...summary, sampleCapped: capped },
      telemetryEverRecorded: (callTotalAnyMode ?? 0) > 0,
      webhooks: {
        received, statusConflicts: conflicts, creditFailures: creditFailed, suspenseStagingFailures: stagingFailed,
        signatureFailures: sigFail.count ?? 0, lastReceivedAt: lastReceived,
      },
      pending: { providerTransactionsOver30Min: pendingOld ?? 0, paymentReferencesPending: pendingRefs ?? 0 },
      notAvailable: [
        "Live provider balance, unless fetched explicitly below (needs live VFD access).",
        "Provider-side statements for comparison with the ledger (needs live VFD access).",
      ],
    });
  } catch (err: unknown) {
    fail(res, err, "Failed to load provider health");
  }
});

// GET /admin/ops/provider-balance — asks the provider for CHiUBA's balance held
// there. This is a real outbound call in live mode (read-only; it moves no
// money), so it needs manage_system and is recorded like any other call.
router.get("/provider-balance", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_system")) { res.status(403).json({ error: "Missing permission: manage_system" }); return; }
  try {
    const mock = paymentProvider.isMockMode();
    const b = await paymentProvider.getProviderBalance();
    res.json({ success: true, mock, provider: paymentProvider.name, ...b, note: mock ? "Mock value. It does not reflect real money." : undefined });
  } catch (err: unknown) {
    fail(res, err, "Provider balance unavailable");
  }
});

// GET /admin/ops/jobs — every scheduled job with a judged state, plus recent failures.
router.get("/jobs", async (_req, res) => {
  try {
    const now = new Date();
    const jobs = await getSchedulerStatus();
    const { data: failures } = await supabase.from("scheduler_runs").select("id, job_name, started_at, duration_ms, errors").eq("status", "failed").order("started_at", { ascending: false }).limit(20);
    res.json({
      success: true, generatedAt: now.toISOString(),
      jobs: jobs.map((j) => ({ ...j, expectedEveryMinutes: cronIntervalMinutes(j.schedule), state: assessJob(j as never, now) })),
      recentFailures: failures ?? [],
    });
  } catch (err: unknown) {
    fail(res, err, "Failed to load jobs");
  }
});

// ── Reconciliation & treasury ───────────────────────────────────────────────

// GET /admin/ops/reconciliation — one call for the reconciliation and treasury
// view: latest runs, open mismatches (most severe first, with counts per
// severity), and the treasury position. Mock-mode mismatches are flagged so
// they are never mistaken for a live discrepancy.
router.get("/reconciliation", async (_req, res) => {
  try {
    const countOpen = async (severity: string) => {
      const { count } = await supabase.from("reconciliation_mismatches").select("id", { count: "exact", head: true }).eq("resolved", false).eq("severity", severity);
      return count ?? 0;
    };
    const [runs, mismatches, critical, high, medium, low, health, reserves, forecasts, treasuryAccounts, events, unreconciled, disputed] = await Promise.all([
      getRecentRuns(15), getOpenMismatches({ limit: 100 }),
      countOpen("critical"), countOpen("high"), countOpen("medium"), countOpen("low"),
      getCurrentHealth(), getActiveReserves(), getPendingForecasts(), getTreasuryAccounts(), getRecentLiquidityEvents(20),
      supabase.from("settlement_states").select("transaction_id", { count: "exact", head: true }).eq("final_state", "unreconciled"),
      supabase.from("settlement_states").select("transaction_id", { count: "exact", head: true }).eq("final_state", "dispute"),
    ]);
    res.json({
      success: true,
      runs,
      openMismatchCounts: { critical, high, medium, low },
      mismatches: (mismatches as Record<string, unknown>[]).map((m) => ({ ...m, mockMode: String(m.description ?? "").startsWith("[MOCK MODE") })),
      treasury: { health, reserves, totalReserved: reserves.reduce((a, r) => a + Number(r.amount ?? 0), 0), forecasts, accounts: treasuryAccounts, recentEvents: events },
      settlement: { unreconciled: unreconciled.count ?? 0, disputed: disputed.count ?? 0 },
      externalReconciliation: {
        available: !paymentProvider.isMockMode(),
        provider: paymentProvider.name,
        note: paymentProvider.isMockMode()
          ? "The payment provider is in mock mode. CHiUBA cannot yet compare its ledger with money actually held at VFD; every check on this page is internal."
          : "Live provider. The provider-balance check compares the ledger to the provider-reported balance.",
      },
    });
  } catch (err: unknown) {
    fail(res, err, "Failed to load reconciliation");
  }
});

// ── Outward payments waiting for the provider's answer (D2) ─────────────────────
// A withdrawal / airtime / data / bill payment that was debited and whose provider outcome is unknown stays pending
// until the provider says whether it paid. These two routes let an operator see them and ask CHiUBA to settle one now.

// GET /admin/ops/payments/unresolved
// DR-OW3 Stage C: fee exceptions (a fee that could not be collected after a CONFIRMED withdrawal). Read-only reconciliation list and ONE authorised write-off per exception. Both need the existing finance permission manage_finance_inputs.
// A write-off changes the operational status only: it moves no money, creates no ledger entry or transaction, and always needs a reason and a REQUIRED audit record. There is no threshold and no automatic write-off. No collection route exists.
router.get("/outward-fees/uncollected", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_finance_inputs")) { res.status(403).json({ error: "Missing permission: manage_finance_inputs" }); return; }
  try {
    const st = typeof req.query.status === "string" && ["open", "written_off", "all"].includes(req.query.status) ? (req.query.status as "open" | "written_off" | "all") : "open";
    res.json({ success: true, ...(await listUncollectedOutwardFees({ status: st, limit: clampInt(req.query.limit, 100, 1, 200), offset: clampInt(req.query.offset, 0, 0, 1_000_000) })) });
  } catch (err: unknown) { fail(res, err, "Failed to load fee exceptions"); }
});

router.post("/payments/:transactionId/fee-write-off", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_finance_inputs")) { res.status(403).json({ error: "Missing permission: manage_finance_inputs" }); return; }
  const transactionId = String(req.params.transactionId);
  if (!isUuid(transactionId)) { res.status(400).json({ error: "Transaction id must be a UUID" }); return; }
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  try {
    const out = await writeOffUncollectedFee({ transactionId, actorId: req.userId, reason });
    switch (out.result) {
      case "written_off": res.json({ success: true, result: "written_off", message: "The fee exception was written off. No money moved and no ledger entry was created." }); return;
      case "already_written_off": res.status(409).json({ error: "This fee exception was already written off. Nothing was changed.", result: "already_written_off" }); return;
      case "refused": res.status(400).json({ error: out.detail ?? "Refused", result: "refused" }); return;
      default: res.status(404).json({ error: "This payment has no uncollected fee to write off.", result: out.result, detail: out.detail });
    }
  } catch (err: unknown) {
    if (err instanceof AuditUnavailableError) { res.status(503).json({ error: "The audit trail is unavailable, so nothing was changed. Try again shortly." }); return; }
    fail(res, err, "Failed to write off the fee exception");
  }
});

router.get("/payments/unresolved", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) { res.status(403).json({ error: "Missing permission: reverse_transactions" }); return; }
  try {
    res.json({ success: true, payments: await listUnresolvedOutwardPayments(clampInt(req.query.limit, 100, 1, 200), clampInt(req.query.offset, 0, 0, 1_000_000), sanitizeSearchTerm(req.query.q)) });   // no age limit: a payment stays listed until a properly evidenced terminal resolution
  } catch (err: unknown) {
    fail(res, err, "Failed to load unresolved payments");
  }
});

// GET /admin/ops/payments/:transactionId/history
// The recovery decisions recorded for one payment, from the required audit trail (who attached evidence, who approved, any refusal because evidence contradicted the provider), plus how many provider
// attempts exist. Read-only.
router.get("/payments/:transactionId/history", async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) { res.status(403).json({ error: "Missing permission: reverse_transactions" }); return; }
  const transactionId = String(req.params.transactionId);
  if (!isUuid(transactionId)) { res.status(400).json({ error: "Transaction id must be a UUID" }); return; }
  try {
    const [audit, attempts] = await Promise.all([
      supabase.from("audit_logs").select("id, action, outcome, actor_id, reason, created_at").eq("transaction_id", transactionId).like("action", "outward_payment%").order("created_at", { ascending: false }).limit(100),
      supabase.from("transaction_attempts").select("id", { count: "exact", head: true }).eq("transaction_id", transactionId),
    ]);
    if (audit.error) throw audit.error;
    if (attempts.error) throw attempts.error;
    res.json({ success: true, audit: audit.data ?? [], attempts: attempts.count ?? 0 });
  } catch (err: unknown) {
    fail(res, err, "Failed to load the payment's recovery history");
  }
});

// POST /admin/ops/payments/:transactionId/resolve   { reason }
// The operator does NOT choose the outcome. CHiUBA asks the provider for the payment's status and acts only on a
// definite answer: provider says paid -> the payment is completed; provider says failed -> the customer is refunded;
// anything else -> nothing changes. An operator therefore cannot complete a payment the provider says failed, refund
// one it says succeeded, or cause either twice (one claim at a time, keyed reversal and fee, ledger checked first).
router.post("/payments/:transactionId/resolve", tierAIntent("outward_payment_resolve", { targetType: "transaction" }), async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) { res.status(403).json({ error: "Missing permission: reverse_transactions" }); return; }
  const transactionId = String(req.params.transactionId);
  if (!isUuid(transactionId)) { res.status(400).json({ error: "Transaction id must be a UUID" }); return; }
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!reason) { res.status(400).json({ error: "A reason is required" }); return; }
  try {
    const out = await resolveOutwardPaymentByOperator({ transactionId, actorId: req.userId, reason });
    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "outward_payment_resolve", targetEntityType: "transaction", targetEntityId: transactionId,
      afterState: { result: out.result }, reason, metadata: { detail: "detail" in out ? out.detail : undefined },
    });
    switch (out.result) {
      case "completed": res.json({ success: true, result: "completed", message: "The provider confirmed the payment. It has been completed." }); return;
      case "reversed": res.json({ success: true, result: "reversed", message: "The provider confirmed the payment failed. The customer has been refunded." }); return;
      case "already_resolved": res.json({ success: true, result: "already_resolved", message: "This payment was already settled. Nothing was changed." }); return;
      case "held_for_review": res.status(409).json({ error: "The provider reports this payment as successful, but the customer was already refunded. Nothing was changed. It is flagged for a decision by a person: do not refund or resend.", result: "held_for_review", detail: out.detail }); return;
      case "busy": res.status(409).json({ error: "Another resolution of this payment is in progress. Try again in a minute.", result: "busy" }); return;
      case "still_unknown": res.status(409).json({ error: "The provider has not confirmed the result. Nothing was changed. Do not refund or resend; check with the provider and try again.", result: "still_unknown", detail: out.detail }); return;
      default: res.status(404).json({ error: "This is not a payment waiting for a provider result.", result: out.result, detail: "detail" in out ? out.detail : undefined });
    }
  } catch (err: unknown) {
    fail(res, err, "Failed to resolve payment");
  }
});

// POST /admin/ops/payments/:transactionId/evidence   { outcome: "provider_paid" | "provider_not_paid", source, reference, note }
// Step 1 of resolving a payment the provider can no longer answer for: a person ATTACHES evidence (a provider statement line, the provider's written confirmation, a bank statement). This changes no status and moves
// no money. A REQUIRED audit record is written first; if the audit trail is unavailable nothing happens.
router.post("/payments/:transactionId/evidence", tierAIntent("outward_payment_evidence", { targetType: "transaction" }), async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) { res.status(403).json({ error: "Missing permission: reverse_transactions" }); return; }
  const transactionId = String(req.params.transactionId);
  if (!isUuid(transactionId)) { res.status(400).json({ error: "Transaction id must be a UUID" }); return; }
  const b = (req.body ?? {}) as Record<string, unknown>;
  try {
    const out = await attachOperatorEvidence({ transactionId, actorId: req.userId, outcome: b.outcome as "provider_paid" | "provider_not_paid", source: String(b.source ?? ""), reference: String(b.reference ?? ""), note: String(b.note ?? "") });
    if (!out.ok) { res.status(400).json({ error: out.reason }); return; }
    await auditBestEffort({ key: newAuditKey(),  actorId: req.userId, actionType: "outward_payment_evidence_attach", targetEntityType: "transaction", targetEntityId: transactionId, afterState: { evidenceId: out.evidenceId }, reason: String(b.note ?? "").slice(0, 300), metadata: { source: b.source, outcome: b.outcome } });
    res.status(201).json({ success: true, evidenceId: out.evidenceId, message: "Evidence recorded. It has NOT changed the payment: a different authorised person must now approve a resolution from it." });
  } catch (err: unknown) {
    if (err instanceof AuditUnavailableError) { res.status(503).json({ error: "The audit trail is unavailable, so nothing was recorded. Try again shortly." }); return; }
    fail(res, err, "Failed to attach evidence");
  }
});

// POST /admin/ops/payments/:transactionId/resolve-with-evidence   { evidenceId, reason }
// Step 2: a DIFFERENT authorised person approves a resolution from the attached evidence. The provider's own definite answer still decides if it can give one; evidence that contradicts it refuses and
// changes nothing. Uses the same single-claim, keyed refund and keyed fee as every other path, so it can happen at most once.
router.post("/payments/:transactionId/resolve-with-evidence", tierAIntent("outward_payment_resolve_with_evidence", { targetType: "transaction" }), async (req, res) => {
  if (!hasPermission(req.adminRole, "reverse_transactions")) { res.status(403).json({ error: "Missing permission: reverse_transactions" }); return; }
  const transactionId = String(req.params.transactionId);
  if (!isUuid(transactionId)) { res.status(400).json({ error: "Transaction id must be a UUID" }); return; }
  const b = (req.body ?? {}) as Record<string, unknown>;
  try {
    const out = await resolveWithOperatorEvidence({ transactionId, actorId: req.userId, evidenceId: String(b.evidenceId ?? ""), reason: String(b.reason ?? "") });
    await auditBestEffort({ key: newAuditKey(),  actorId: req.userId, actionType: "outward_payment_resolve_with_evidence", targetEntityType: "transaction", targetEntityId: transactionId, afterState: { result: out.result }, reason: String(b.reason ?? "").slice(0, 300), metadata: { evidenceId: b.evidenceId, detail: "detail" in out ? out.detail : undefined } });
    switch (out.result) {
      case "completed": res.json({ success: true, result: "completed", message: "Completed from the attached evidence." }); return;
      case "reversed": res.json({ success: true, result: "reversed", message: "The customer has been refunded from the attached evidence." }); return;
      case "already_resolved": res.json({ success: true, result: "already_resolved", message: "This payment was already settled. Nothing was changed." }); return;
      case "held_for_review": res.status(409).json({ error: "The provider reports this payment as successful, but the customer was already refunded. Nothing was changed. It is flagged for a decision by a person: do not refund or resend.", result: "held_for_review", detail: out.detail }); return;
      case "busy": res.status(409).json({ error: "Another resolution of this payment is in progress. Try again in a minute.", result: "busy" }); return;
      case "refused": res.status(409).json({ error: "detail" in out ? out.detail : "Refused", result: "refused" }); return;
      default: res.status(404).json({ error: "This is not a payment waiting for a provider result.", result: out.result, detail: "detail" in out ? out.detail : undefined });
    }
  } catch (err: unknown) {
    if (err instanceof AuditUnavailableError) { res.status(503).json({ error: "The audit trail is unavailable, so nothing was changed. Try again shortly." }); return; }
    fail(res, err, "Failed to resolve payment from evidence");
  }
});

export default router;
