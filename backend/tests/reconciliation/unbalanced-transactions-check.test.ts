import { describe, it, expect, afterEach } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { createHash } from "crypto";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { deleteTransactionsFixture } from "../helpers/financialFixtures";
import { runReconciliation, shouldEvaluateForUnbalancedCheck, isTestReference } from "../../src/lib/reconciliation";

// R-040 — checkUnbalancedTransactions() already called getTestUserIds() and
// filtered by it, but the filter's own condition (`!tx.initiated_by ||
// !testUserIds.has(tx.initiated_by)`) unconditionally KEPT (never excluded)
// any transaction with a NULL initiated_by — exactly the shape of a
// test-fixture row inserted directly, bypassing every real
// transaction-creation code path that would set a real initiated_by.
//
// The fix (reconciliation.ts's shouldEvaluateForUnbalancedCheck()) is
// deliberately narrow and type-aware: a NULL initiated_by transaction is
// excluded ONLY when it is NOT the one legitimate real case
// (transaction_type === "suspense_credit") AND its reference matches the
// codebase's own established test-reference convention (ZZ-prefixed or
// "TEST"-labeled). A NULL-initiated_by transaction with no reference at
// all, or a suspense_credit row, is deliberately NEVER excluded.
//
// The predicate is exported as a pure, DB-free function specifically so it
// can be unit-tested directly, instead of through a full
// checkUnbalancedTransactions() → runReconciliation() run — this check's
// own real-world runtime against this project's live transaction volume
// was measured at 5+ minutes per run during this work (the same
// characteristic docs/RECOMMENDATIONS.md's R-038 already documents for a
// full reconciliation sweep), making repeated end-to-end runs impractical.
// One real end-to-end smoke test is kept at the bottom of this file
// (skipped by default, see its own comment) to prove the wiring is correct
// against a real live run when that's specifically what's being verified.

describe("Reconciliation — isTestReference()", () => {
  it("matches ZZ-prefixed references (case-insensitive)", () => {
    expect(isTestReference("ZZEFD-1786197652997")).toBe(true);
    expect(isTestReference("zzpay-123")).toBe(true);
    expect(isTestReference("ZZORIG-999")).toBe(true);
  });

  it("matches TEST-labeled references", () => {
    expect(isTestReference("INTEGRITY-TEST-abc123")).toBe(true);
    expect(isTestReference("some-test-ref")).toBe(true);
  });

  it("does not match a real-looking reference", () => {
    expect(isTestReference("SUS-1785939059888-GMKNSC")).toBe(false);
    expect(isTestReference("REAL-REF-12345")).toBe(false);
  });

  it("does not match null/empty", () => {
    expect(isTestReference(null)).toBe(false);
    expect(isTestReference("")).toBe(false);
  });
});

describe("Reconciliation — shouldEvaluateForUnbalancedCheck() (R-040 fix)", () => {
  const testUserIds = new Set(["zz-test-user-1"]);

  it("excludes a transaction whose initiated_by is a known test user (pre-existing behavior, unchanged)", () => {
    const tx = { initiated_by: "zz-test-user-1", transaction_type: "transfer", reference: "REF-1" };
    expect(shouldEvaluateForUnbalancedCheck(tx, testUserIds)).toBe(false);
  });

  it("evaluates a transaction whose initiated_by is a real (non-test) user (pre-existing behavior, unchanged)", () => {
    const tx = { initiated_by: "real-user-1", transaction_type: "transfer", reference: "REF-1" };
    expect(shouldEvaluateForUnbalancedCheck(tx, testUserIds)).toBe(true);
  });

  it("excludes a NULL-initiated_by transaction with a ZZ-prefixed reference (the R-040 fix — noise correctly excluded)", () => {
    const tx = { initiated_by: null, transaction_type: "emergency_fund_disbursement", reference: "ZZEFD-12345" };
    expect(shouldEvaluateForUnbalancedCheck(tx, testUserIds)).toBe(false);
  });

  it("excludes a NULL-initiated_by transaction with a TEST-labeled reference", () => {
    const tx = { initiated_by: null, transaction_type: "fee", reference: "INTEGRITY-TEST-abc" };
    expect(shouldEvaluateForUnbalancedCheck(tx, testUserIds)).toBe(false);
  });

  it("evaluates a NULL-initiated_by transaction with NO reference at all — the harder, ambiguous shape must NOT be hidden", () => {
    const tx = { initiated_by: null, transaction_type: "emergency_fund_disbursement", reference: null };
    expect(shouldEvaluateForUnbalancedCheck(tx, testUserIds)).toBe(true);
  });

  it("evaluates a NULL-initiated_by transaction with a real (non-test) reference", () => {
    const tx = { initiated_by: null, transaction_type: "transfer", reference: "REAL-REF-999" };
    expect(shouldEvaluateForUnbalancedCheck(tx, testUserIds)).toBe(true);
  });

  it("ALWAYS evaluates a suspense_credit transaction, regardless of reference — the one legitimate real NULL-initiator case", () => {
    const withRealRef = { initiated_by: null, transaction_type: "suspense_credit", reference: "SUS-123-ABC" };
    const withZzRef    = { initiated_by: null, transaction_type: "suspense_credit", reference: "ZZFAKE-123" };
    const withNoRef     = { initiated_by: null, transaction_type: "suspense_credit", reference: null };
    expect(shouldEvaluateForUnbalancedCheck(withRealRef, testUserIds)).toBe(true);
    expect(shouldEvaluateForUnbalancedCheck(withZzRef, testUserIds)).toBe(true);
    expect(shouldEvaluateForUnbalancedCheck(withNoRef, testUserIds)).toBe(true);
  });
});

// ── Real end-to-end smoke test ──────────────────────────────────────────────
// Proves the extracted predicate is actually wired into the real
// checkUnbalancedTransactions() function end-to-end, against a real
// reconciliation run — not just tested in isolation above. Skipped by
// default (describe.skip) because this specific check's own real runtime
// against this project's live transaction volume exceeds 5 minutes — run it
// deliberately (remove .skip, or `vitest run -t "end-to-end"`) when
// specifically verifying the real wiring, not as part of routine test runs.
let createdTxIds: string[] = [];
let createdEntryIds: string[] = [];

afterEach(async () => {
  if (createdEntryIds.length > 0) await supabase.from("ledger_entries").delete().in("id", createdEntryIds);
  if (createdTxIds.length > 0) await deleteTransactionsFixture(createdTxIds);   // owner-side cleanup of a disposable database (OW-60(d))
  createdTxIds = [];
  createdEntryIds = [];
});

describe.skip("Reconciliation — checkUnbalancedTransactions end-to-end (real run, slow — see skip comment above)", () => {
  it("excludes ZZ-referenced test noise and still flags a real anomaly, via a real live reconciliation run", async () => {
    // a REAL-looking fixture must be created without the system test-origin marker (OW-37), or reconciliation would exclude it like a ZZ_TEST-named user
    const priorMarking = process.env.TEST_ORIGIN_MARKING; process.env.TEST_ORIGIN_MARKING = "0";
    let user: Awaited<ReturnType<typeof createTestUser>>;
    try { user = await createTestUser(`unbal-e2e-${Date.now()}`); } finally { if (priorMarking === undefined) delete process.env.TEST_ORIGIN_MARKING; else process.env.TEST_ORIGIN_MARKING = priorMarking; }
    await supabase.from("profiles").update({ full_name: `Real E2E Fixture ${Date.now()}` }).eq("user_id", user.userId);
    const { data: account } = await supabase.from("accounts").select("id").eq("owner_id", user.userId).maybeSingle();
    if (!account) throw new Error("test user has no account");

    async function insertBroken(initiated_by: string | null, reference: string | null): Promise<string> {
      const txId = uuidv4();
      const amount = 777;
      await supabase.from("transactions").insert({
        id: txId, reference, transaction_type: "transfer", status: "success", total_amount: amount, currency: "NGN", initiated_by,
      });
      createdTxIds.push(txId);
      const { data: entry } = await supabase.from("ledger_entries").insert({
        transaction_id: txId, account_id: account.id, entry_type: "debit", amount, currency: "NGN",
        balance_before: 0, balance_after: amount,
        entry_hash: createHash("sha256").update(`${txId}-${amount}`).digest("hex"),
        previous_hash: "GENESIS",
      }).select("id").single();
      if (entry) createdEntryIds.push(entry.id);
      return txId;
    }

    const noiseTxId = await insertBroken(null, `ZZFAKE-${Date.now()}`);
    const realTxId  = await insertBroken(user.userId, `REAL-REF-${Date.now()}`);

    const summary = await runReconciliation("unbalanced_transaction");
    expect(summary.status).toBe("completed");

    const { data: mismatches } = await supabase
      .from("reconciliation_mismatches")
      .select("description")
      .eq("run_id", summary.runId)
      .eq("issue_type", "unbalanced_transaction");

    const noiseFlagged = (mismatches ?? []).some(m => m.description.includes(noiseTxId));
    const realFlagged  = (mismatches ?? []).some(m => m.description.includes(realTxId));

    expect(noiseFlagged, "ZZ-referenced NULL-initiated_by noise must be excluded").toBe(false);
    expect(realFlagged, "a real user's genuine anomaly must still be detected").toBe(true);
  }, 900000);
});
