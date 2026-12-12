// An in-memory stand-in for the database, the ledger and the payment provider, so the REAL money routes
// (wallet, utilities, webhooks) and the REAL outwardPayments module can be exercised without any network or live
// project. Mirrors the live constraints that matter: transactions.idempotency_key is UNIQUE and payment_references
// has no uniqueness. The ledger functions here mimic the real ones' effects (balance + one ledger row per posting);
// the real functions' own arithmetic is covered separately by ledger-rpc.isolated.test.ts.

import { ProviderNotSentError } from "../../src/lib/payments/PaymentProvider";

type Row = Record<string, any>;
export const LATENCY_MS = 2;
const sleep = (ms = LATENCY_MS) => (limits.noLatency ? Promise.resolve() : new Promise<void>(r => setTimeout(r, ms)));

export const db = {
  accounts: [] as Row[], transactions: [] as Row[], payment_references: [] as Row[], ledger_entries: [] as Row[],
  transaction_attempts: [] as Row[], scheduled_payments: [] as Row[], audit_logs: [] as Row[], operational_outcomes: [] as Row[],
};
export type Table = keyof typeof db;
/** Failure injection: ledger operations that throw once, and a table update that fails (returns an error) on its Nth call. */
export const faults = {
  ledger: {} as Record<string, number>,                       // e.g. { split: 1 } => the next split throws once
  ledgerDbCode: null as null | string,                        // when set, the injected ledger error carries this PostgreSQL code (a DEFINITIVE database refusal); otherwise it looks like a lost/unreadable answer
  failUpdate: null as null | { table: string; nth: number | number[]; seen: number; message?: string },   // nth: the call number(s) that fail
  emitFail: false,                                            // the next emitted events are NOT recorded (the real emitEvent returns id null, it does not throw)
  failInsert: null as null | { table: string; code: string; message?: string },   // the next insert into this table is refused once, with this database error code (for example 23505, a unique violation)
};
export const resetFaults = () => { faults.ledger = {}; faults.ledgerDbCode = null; faults.failUpdate = null; faults.failInsert = null; faults.emitFail = false; };
const ledgerFault = (op: string) => { if ((faults.ledger[op] ?? 0) > 0) { faults.ledger[op] -= 1; const e: any = new Error(`injected ${op} failure`); if (faults.ledgerDbCode) e.dbCode = faults.ledgerDbCode; throw e; } };
export const events: Row[] = [];
export const signals: Row[] = [];
export const reserves = { locked: [] as string[], released: [] as Array<{ id: string; reason: string }> };
export const liquidity: Row[] = [];
/** Like PostgREST: a select returns at most this many rows per request (the live default is 1,000). */
export const limits = { maxRows: Infinity, noLatency: false };

// IN-MEMORY STAND-IN for the database function post_reversal_credit (20261125100000), installed by resetAll(). Deliberately small: the real function is proved against PostgreSQL by tests/transactions/atomic-posting-v2.live.test.ts.
// Semantics reproduced: replay of the same key (NULL balance); resume of a keyed row that has no ledger entry; CG043 when ANY other reversal or refund transaction of the same original already has ledger entries;
// otherwise one row and one credit. A promise chain serialises calls, standing in for the original-row lock.
let reversalLock: Promise<unknown> = Promise.resolve(); let reversalSeq = 0;
export function installPostReversalCredit() {
  reversalLock = Promise.resolve();
  rpcHandlers["post_reversal_credit"] = (a: any) => { const run = reversalLock.then(async () => {
    const rows = db.transactions as Row[]; const entries = db.ledger_entries as Row[];
    const existing = rows.find(x => x.idempotency_key === a.p_key);
    if (existing) {
      if (entries.some(e => e.transaction_id === existing.id)) return { data: [{ transaction_id: existing.id, outcome: "replay", balance_after: null }], error: null };
      const r = await post("credit", { accountId: a.p_account, transactionId: existing.id, amount: a.p_amount, referenceId: a.p_original, referenceType: "reversal" });
      existing.status = "success";
      return { data: [{ transaction_id: existing.id, outcome: "resumed", balance_after: r.balanceAfter }], error: null };
    }
    const dup = rows.find(x => ["reversal", "refund"].includes(x.transaction_type) && x.metadata?.originalTransactionId === a.p_original && entries.some(e => e.transaction_id === x.id));
    if (dup) return { data: null, error: { code: "CG043", message: "already reversed" } };
    const id = `rcv-fake-${++reversalSeq}`;
    rows.push({ id, reference: `REV-FAKE-${reversalSeq}`, transaction_type: "reversal", status: "pending", total_amount: a.p_amount, currency: "NGN", initiated_by: a.p_user, idempotency_key: a.p_key, metadata: a.p_metadata });
    let r: { balanceAfter: number };
    try { r = await post("credit", { accountId: a.p_account, transactionId: id, amount: a.p_amount, referenceId: a.p_original, referenceType: "reversal" }); }
    catch (e) { const i = rows.findIndex(x => x.id === id); if (i >= 0 && !entries.some(x => x.transaction_id === id)) rows.splice(i, 1); throw e; }   // atomic: a failed posting leaves no row (a committed-then-lost one keeps it)
    (rows.find(x => x.id === id) as Row).status = "success";
    return { data: [{ transaction_id: id, outcome: "posted", balance_after: r.balanceAfter }], error: null };
  }); reversalLock = run.catch(() => undefined); return run; };
}

// IN-MEMORY STAND-IN for post_fee_charge (20261125100000), installed by resetAll(): replay of the same key (NULL balance); otherwise ONE row (pending then success) and the two ledger entries (payer debit, operating credit),
// all or nothing: a failed posting leaves no row. Real behaviour is proved by tests/transactions/atomic-posting-v2.live.test.ts.
let feeLock: Promise<unknown> = Promise.resolve(); let feeSeq = 0;
export function installPostFeeCharge() {
  feeLock = Promise.resolve();
  rpcHandlers["post_fee_charge"] = (a: any) => { const run = feeLock.then(async () => {
    const rows = db.transactions as Row[]; const entries = db.ledger_entries as Row[];
    const existing = rows.find(x => x.idempotency_key === a.p_key);
    if (existing && entries.some(e => e.transaction_id === existing.id)) return { data: [{ transaction_id: existing.id, outcome: "replay", balance_after: null }], error: null };
    const id = existing?.id ?? `fee-fake-${++feeSeq}`;
    if (!existing) rows.push({ id, reference: `FEE-FAKE-${feeSeq}`, transaction_type: "fee", status: "pending", total_amount: a.p_amount, currency: "NGN", initiated_by: a.p_user, idempotency_key: a.p_key, metadata: a.p_metadata });
    let r: { payerBalanceAfter: number };
    try { r = await fakeLedger.chargePlatformFee({ payerAccountId: a.p_payer_account, operatingAccountId: a.p_operating_account, transactionId: id, amount: a.p_amount }); }
    catch (e) { const i = rows.findIndex(x => x.id === id); if (i >= 0 && !existing && !entries.some(x => x.transaction_id === id)) rows.splice(i, 1); throw e; }
    (rows.find(x => x.id === id) as Row).status = "success";
    return { data: [{ transaction_id: id, outcome: existing ? "resumed" : "posted", balance_after: r.payerBalanceAfter }], error: null };
  }); feeLock = run.catch(() => undefined); return run; };
}

export function resetAll() {
  resetFaults();
  installPostReversalCredit();
  installPostFeeCharge();
  for (const k of Object.keys(db) as Table[]) db[k] = [];
  limits.maxRows = Infinity; limits.noLatency = false;
  events.length = 0; signals.length = 0; reserves.locked = []; reserves.released = []; liquidity.length = 0;
  provider.reset();
}

// jsonb containment (@>): every key of the pattern is present with an equal value; nested objects are matched recursively (as PostgreSQL does), arrays and scalars by equality
const contains = (value: any, pattern: Record<string, unknown>): boolean => !!value && Object.entries(pattern).every(([k, v]) => (v && typeof v === "object" && !Array.isArray(v)) ? contains(value[k], v as Record<string, unknown>) : value[k] === v);

export function from(table: string) {
  const rows = (db as Record<string, Row[]>)[table] ?? ((db as Record<string, Row[]>)[table] = []);
  let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  let upsertOn: string[] = [];
  let range: [number, number] | null = null;
  let payload: Row = {};
  const filters: Array<(r: Row) => boolean> = [];
  const sorters: Array<{ c: string; asc: boolean }> = [];
  let head = false, wantRow = false, one: "single" | "maybe" | null = null, max = Infinity;

  const run = async () => {
    if (op === "insert" && faults.failInsert && faults.failInsert.table === table) {
      const f = faults.failInsert; faults.failInsert = null;
      return { data: null, error: { code: f.code, message: f.message ?? "injected insert failure" }, count: null };
    }
    await sleep();
    if ((op === "insert" || op === "upsert") && Array.isArray(payload)) {
      for (const item of payload as Row[]) {
        const existing = op === "upsert" ? rows.find(r => upsertOn.every(k => r[k] === item[k])) : undefined;
        if (existing) Object.assign(existing, item);
        else rows.push({ id: item.id ?? `${table}-${rows.length + 1}-${Math.random().toString(36).slice(2, 6)}`, ...item });
      }
      return { data: null, error: null, count: null };
    }
    if (op === "upsert") {   // single-object upsert (ON CONFLICT DO UPDATE), like PostgREST: only the columns in the payload are changed on conflict
      const existing = rows.find(r => upsertOn.every(k => r[k] === payload[k]));
      const defaults: Row = table === "group_emergency_fund_debts" ? { status: "outstanding", repaid_amount: 0, remaining_amount: payload.original_amount } : {};
      const stored: Row = existing ? Object.assign(existing, payload) : (rows.push({ id: payload.id ?? `${table}-${rows.length + 1}-${Math.random().toString(36).slice(2, 6)}`, ...defaults, ...payload }), rows[rows.length - 1]);
      const copyOf = JSON.parse(JSON.stringify(stored));
      if (one) return { data: copyOf, error: null, count: null };
      return { data: wantRow ? [copyOf] : null, error: null, count: null };
    }
    if (op === "insert" && !Array.isArray(payload) && payload.id !== undefined && rows.some(r => r.id === payload.id)) {
      return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint "${table}_pkey"` }, count: null };
    }
    if (op === "insert") {
      if (table === "transactions" && payload.idempotency_key && rows.some(r => r.idempotency_key === payload.idempotency_key)) {
        return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "transactions_idempotency_key_key"' }, count: null };
      }
      // the two partial unique indexes that act as locks: one running reconciliation run overall, one running row per scheduler job
      if (table === "reconciliation_runs" && payload.status === "running" && rows.some(r => r.status === "running")) {
        return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "reconciliation_runs_one_active"' }, count: null };
      }
      // one HELD payout hold per (group, cycle): the partial unique index of group_payout_holds
      if (table === "group_payout_holds" && payload.status === "held" && rows.some(r => r.status === "held" && r.group_id === payload.group_id && r.cycle_number === payload.cycle_number)) {
        return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "ux_group_payout_holds_one_held"' }, count: null };
      }
      if (table === "scheduler_runs" && payload.status === "running" && rows.some(r => r.status === "running" && r.job_name === payload.job_name)) {
        return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "scheduler_runs_one_active_per_job"' }, count: null };
      }
      const now = new Date().toISOString();
      const row: Row = { id: payload.id ?? `${table}-${rows.length + 1}-${Math.random().toString(36).slice(2, 6)}`, ...(table === "transactions" ? { status: "pending", created_at: now, updated_at: now } : {}), ...(table === "statement_requests" ? { status: "pending", requested_at: now } : {}), ...payload };
      rows.push(row);
      return { data: wantRow ? row : null, error: null, count: null };
    }
    let matched = rows.filter(r => filters.every(f => f(r)));
    if (sorters.length) {
      // like the database: order by the given columns (later ones break ties); a missing value sorts as equal
      matched = matched.map((r, i) => ({ r, i })).sort((x, y) => {
        for (const { c, asc } of sorters) {
          const a = x.r[c], b = y.r[c];
          if (a === undefined || b === undefined || a === b) continue;
          return (a < b ? -1 : 1) * (asc ? 1 : -1);
        }
        return x.i - y.i;
      }).map(o => o.r);
    }
    matched = matched.slice(0, max);
    if (range) matched = matched.slice(range[0], range[1] + 1);
    if (op === "select" && matched.length > limits.maxRows) matched = matched.slice(0, limits.maxRows);
    if (op === "update" && faults.failUpdate && faults.failUpdate.table === table) {
      faults.failUpdate.seen += 1;
      if ([faults.failUpdate.nth].flat().includes(faults.failUpdate.seen)) return { data: null, error: { message: faults.failUpdate.message ?? "injected update failure" }, count: null };
    }
    if (op === "delete") { for (const r of matched) rows.splice(rows.indexOf(r), 1); return { data: wantRow ? matched.map(r => ({ id: r.id })) : null, error: null, count: null }; }
    if (op === "update") { matched.forEach(r => Object.assign(r, payload)); return { data: wantRow ? matched.map(r => ({ id: r.id })) : null, error: null, count: null }; }
    // A real database hands back COPIES: code that does `row.balance += x` on a result must not change the stored row.
    const copy = <T,>(v: T): T => (v == null ? v : JSON.parse(JSON.stringify(v)));
    if (head) return { data: null, error: null, count: matched.length };
    if (one === "maybe") return matched.length > 1 ? { data: null, error: { code: "PGRST116", message: "multiple rows returned" }, count: null } : { data: copy(matched[0] ?? null), error: null, count: null };
    if (one === "single") return matched[0] ? { data: copy(matched[0]), error: null, count: null } : { data: null, error: { message: "no rows" }, count: null };
    return { data: copy(matched), error: null, count: matched.length };
  };

  const b: any = {
    select: (_c?: string, opts?: { head?: boolean }) => { if (opts?.head) head = true; if (op !== "select") wantRow = true; return b; },
    insert: (p: Row) => { op = "insert"; payload = p; return b; },
    upsert: (p: Row, o?: { onConflict?: string }) => { op = "upsert"; payload = p; upsertOn = (o?.onConflict ?? "id").split(","); return b; },
    range: (from: number, to: number) => { range = [from, to]; return b; },
    update: (p: Row) => { op = "update"; payload = p; return b; },
    delete: () => { op = "delete"; return b; },
    eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return b; },
    neq: (c: string, v: unknown) => { filters.push(r => r[c] !== v); return b; },
    gt: (c: string, v: unknown) => { filters.push(r => r[c] > (v as never)); return b; },
    gte: (c: string, v: unknown) => { filters.push(r => r[c] >= (v as never)); return b; },
    lt: (c: string, v: unknown) => { filters.push(r => r[c] < (v as never)); return b; },
    lte: (c: string, v: unknown) => { filters.push(r => r[c] <= (v as never)); return b; },
    in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return b; },
    or: (_expr: string) => b,   // not evaluated: tests that use .or() arrange their rows so every row qualifies
    is: (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return b; },
    not: (c: string, op: string, v: unknown) => { filters.push(r => (op === "is" ? (r[c] ?? null) !== v : op === "eq" ? r[c] !== v : true)); return b; },
    // LIKE with % wildcards and backslash escapes (case-sensitive, like the database)
    like: (c: string, pat: string) => {
      let re = "^";
      for (let i = 0; i < pat.length; i++) {
        const ch = pat[i];
        if (ch === "\\" && i + 1 < pat.length) { re += pat[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); continue; }
        re += ch === "%" ? "[\\s\\S]*" : ch === "_" ? "[\\s\\S]" : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }
      const rx = new RegExp(re + "$");
      filters.push(r => typeof r[c] === "string" && rx.test(r[c]));
      return b;
    },
    ilike: (c: string, pat: string) => { const re = new RegExp("^" + pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i"); filters.push(r => typeof r[c] === "string" && re.test(r[c])); return b; },
    contains: (c: string, p: Record<string, unknown>) => { filters.push(r => contains(r[c], p)); return b; },
    order: (c: string, o?: { ascending?: boolean }) => { sorters.push({ c, asc: o?.ascending !== false }); return b; },
    limit: (n: number) => { max = n; return b; },
    maybeSingle: () => { one = "maybe"; return run(); },
    single: () => { one = "single"; return run(); },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
  };
  return b;
}
/** Database functions (supabase.rpc) a test registers; an unregistered one behaves like a function that does not exist. */
export const rpcHandlers: Record<string, (args: any) => Promise<{ data: any; error: any }> | { data: any; error: any }> = {};
/** The real reconcile_fail_transaction_if_no_ledger: fail only if still pending AND no ledger entry exists (the lock is implicit here: one thread). */
export function fakeFailIfNoLedger(transactionId: string): "failed" | "has_ledger" | "not_pending" {
  const t = db.transactions.find((x: any) => x.id === transactionId);
  if (!t || t.status !== "pending") return "not_pending";
  if (db.ledger_entries.some((e: any) => e.transaction_id === transactionId)) return "has_ledger";
  t.status = "failed"; return "failed";
}
export const fakeSupabase = {
  from,
  rpc: async (name: string, args: any) => rpcHandlers[name] ? rpcHandlers[name](args)
    : name === "reconcile_fail_transaction_if_no_ledger" ? { data: fakeFailIfNoLedger(args.p_transaction_id), error: null }
    : { data: null, error: { message: `function ${name} does not exist` } },
};

// ── ledger ──────────────────────────────────────────────────────────────────────
const acct = (id: string) => { const a = db.accounts.find(x => x.id === id); if (!a) throw new Error(`Account not found: ${id}`); return a; };
export async function post(type: "debit" | "credit", p: { accountId: string; transactionId: string; amount: number; description?: string; referenceId?: string; referenceType?: string; metadata?: Record<string, unknown> }) {
  await sleep();
  ledgerFault(type);   // e.g. faults.ledger.debit = 1 makes the next debit throw once
  const a = acct(p.accountId);
  if (!Number.isInteger(p.amount) || p.amount <= 0) throw new Error("Amount must be a positive whole number of naira");
  if (type === "debit" && a.balance < p.amount) throw new Error("Insufficient funds");
  const before = a.balance;
  a.balance += type === "credit" ? p.amount : -p.amount;
  db.ledger_entries.push({
    id: `le-${db.ledger_entries.length + 1}`, transaction_id: p.transactionId, account_id: p.accountId, entry_type: type, amount: p.amount,
    balance_before: before, balance_after: a.balance, created_at: new Date().toISOString(), description: p.description ?? null,
    reference_id: p.referenceId ?? null, reference_type: p.referenceType ?? null, metadata: p.metadata ?? {}, fee_amount: 0,
  });
  ledgerFault(type + "AfterCommit");   // the entry is written, then the caller is told it failed (e.g. a lost answer)
  return { balanceBefore: before, balanceAfter: a.balance, entryId: `le-${db.ledger_entries.length}` };
}
/** Stand-in for ledger.ts LedgerCallError (src/lib/atomicPosting.ts extends it, so every mock of the ledger module that a writer reaches must export it). */
export class FakeLedgerCallError extends Error { dbCode?: string; constructor(m: string, s?: { code?: string | null }) { super(m); this.name = "LedgerCallError"; if (s?.code) this.dbCode = String(s.code); } }
export const fakeLedger = {
  LedgerCallError: FakeLedgerCallError,
  // one debit + two credits, all or nothing (like process_group_contribution_split)
  creditAccountsSplit: async (p: any) => {
    ledgerFault("split");
    if (p.poolAmount + p.emergencyFundAmount !== p.totalAmount) throw new Error("Split amounts must sum to total");
    const sender = acct(p.senderAccountId);
    if (sender.balance < p.totalAmount) throw new Error("Insufficient funds");
    const sb = sender.balance;
    await post("debit", { accountId: p.senderAccountId, transactionId: p.transactionId, amount: p.totalAmount });
    const pb = acct(p.poolAccountId).balance; await post("credit", { accountId: p.poolAccountId, transactionId: p.transactionId, amount: p.poolAmount });
    const eb = acct(p.emergencyFundAccountId).balance; await post("credit", { accountId: p.emergencyFundAccountId, transactionId: p.transactionId, amount: p.emergencyFundAmount });
    ledgerFault("splitAfterCommit"); // the money moved, but the caller is told it failed (a lost answer)
    return { senderBalanceBefore: sb, senderBalanceAfter: sender.balance, poolBalanceBefore: pb, poolBalanceAfter: acct(p.poolAccountId).balance, emergencyFundBalanceBefore: eb, emergencyFundBalanceAfter: acct(p.emergencyFundAccountId).balance };
  },
  failTransactionIfNoLedger: async (transactionId: string) => { const r: any = await fakeSupabase.rpc("reconcile_fail_transaction_if_no_ledger", { p_transaction_id: transactionId }); if (r.error) throw new Error(r.error.message); return r.data; },
  creditAccount: (p: any) => post("credit", p),
  debitAccount: (p: any) => post("debit", p),
  chargePlatformFee: async (p: any) => {
    await post("debit", { accountId: p.payerAccountId, transactionId: p.transactionId, amount: p.amount });
    const r = await post("credit", { accountId: p.operatingAccountId, transactionId: p.transactionId, amount: p.amount });
    return { payerBalanceBefore: 0, payerBalanceAfter: acct(p.payerAccountId).balance, operatingBalanceBefore: 0, operatingBalanceAfter: r.balanceAfter };
  },
  transferBetweenAccounts: async (p: any) => {
    ledgerFault("transfer");
    if (acct(p.senderAccountId).balance < p.amount) throw new Error("Insufficient funds");
    await post("debit", { accountId: p.senderAccountId, transactionId: p.transactionId, amount: p.amount });
    await post("credit", { accountId: p.recipientAccountId, transactionId: p.transactionId, amount: p.amount });
    ledgerFault("transferAfterCommit"); // the money moved, but the caller is told it failed
    return { senderBalanceBefore: 0, senderBalanceAfter: acct(p.senderAccountId).balance, recipientBalanceBefore: 0, recipientBalanceAfter: acct(p.recipientAccountId).balance };
  },
};

// ── payment provider ────────────────────────────────────────────────────────────
export type Behavior = "success" | "declined" | "pending" | "timeout" | "not_sent";
export const provider = {
  name: "vfd",
  isMockMode: () => false,
  calls: [] as Array<{ op: string; args: unknown[] }>,
  behavior: "success" as Behavior,
  statusAnswer: "success" as "success" | "failed" | "pending" | "throw",
  reset() { this.calls = []; this.behavior = "success"; this.statusAnswer = "success"; },
  async act(op: string, args: unknown[]) {
    this.calls.push({ op, args });
    await sleep();
    switch (this.behavior) {
      case "success": return { success: true, status: "success", reference: String(args[0] ?? ""), providerReference: `PROV-${this.calls.length}`, message: "ok" };
      case "declined": return { success: false, status: "failed", reference: "", providerReference: "", message: "declined" };
      case "pending": return { success: false, status: "pending", reference: "", providerReference: "PROV-PENDING-1", message: "pending" };
      case "timeout": throw new Error("socket hang up (timeout)");
      case "not_sent": throw new ProviderNotSentError("VFD live mode not yet configured");
    }
  },
  nameEnquiry: async () => ({ success: true, accountName: "Test Recipient", accountNumber: "0123456789", bankCode: "058" }),
  transfer(p: unknown) { return provider.act("transfer", [p]); },
  buyAirtime(...a: unknown[]) { return provider.act("buyAirtime", a); },
  buyData(...a: unknown[]) { return provider.act("buyData", a); },
  payBill(...a: unknown[]) { return provider.act("payBill", a); },
  async checkStatus(ref: string) {
    provider.calls.push({ op: "checkStatus", args: [ref] });
    await sleep();
    if (provider.statusAnswer === "throw") throw new Error("status endpoint unavailable");
    return { success: provider.statusAnswer === "success", status: provider.statusAnswer, reference: ref, providerReference: `PROV-${ref}`, message: provider.statusAnswer };
  },
};
export const sends = () => provider.calls.filter(c => c.op !== "checkStatus");

// ── seeding / reading ───────────────────────────────────────────────────────────
export function seedUser(opts: { userId?: string; balance?: number } = {}) {
  const userId = opts.userId ?? "user-1";
  const account = { id: `acct-${userId}`, owner_id: userId, owner_type: "user", account_type: "user_main", account_status: "active", account_number: `99${userId.length}0001`, balance: opts.balance ?? 100_000, provider: "vfd" };
  db.accounts.push(account);
  if (!db.accounts.find(a => a.id === "acct-operating")) db.accounts.push({ id: "acct-operating", owner_id: null, owner_type: "system", account_type: "chiuba_operating", account_status: "active", account_number: "OP1", balance: 0 });
  return { userId, account };
}
export const balanceOf = (id: string) => acct(id).balance;
export const entriesFor = (txId: string) => db.ledger_entries.filter(e => e.transaction_id === txId);
export const txById = (id: string) => db.transactions.find(t => t.id === id)!;
export const eventsOfType = (t: string) => events.filter(e => e.eventType === t);
