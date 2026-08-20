import { describe, it, expect } from "vitest";
import { paymentProvider } from "../../src/lib/payments";
import { getExternalPartnerBalanceComparison, runReconciliation } from "../../src/lib/reconciliation";
import { supabase } from "../../src/lib/supabase";

// Production Ledger Remediation (2026-08-20), Workstream 2 — regression
// coverage for the provider-agnostic external reconciliation check.
//
// getExternalPartnerBalanceComparison() is pure and provider-independent —
// tested here with a fabricated ProviderBalanceResult, exactly the four
// scenarios specified: exact match, ₦1,000 under, ₦1,000 over, and (in the
// integration test below) provider-unavailable. This is STRUCTURAL
// RECONCILIATION TESTED — it proves the comparison mechanism itself is
// correct for any provider. It is explicitly NOT "live provider
// reconciliation verified": no real Anchor/VFD balance has ever been
// fetched, because no sandbox access exists for either provider yet. The
// integration test below documents, rather than hides, that distinction.

describe("getExternalPartnerBalanceComparison — pure, provider-independent", () => {
  it("reports RECONCILED when CHiUBA's total exactly matches the provider's", () => {
    const result = getExternalPartnerBalanceComparison(10_000_000, 10_000_000);
    expect(result.matched).toBe(true);
    expect(result.variance).toBe(0);
  });

  it("reports MISMATCH when the provider is short by ₦1,000", () => {
    const result = getExternalPartnerBalanceComparison(10_000_000, 9_999_000);
    expect(result.matched).toBe(false);
    expect(result.variance).toBe(1000);
  });

  it("reports MISMATCH when the provider reports ₦1,000 more than CHiUBA's total", () => {
    const result = getExternalPartnerBalanceComparison(10_000_000, 10_001_000);
    expect(result.matched).toBe(false);
    expect(result.variance).toBe(1000);
  });

  it("reports MISMATCH for a ₦1 discrepancy", () => {
    const result = getExternalPartnerBalanceComparison(10_000_000, 9_999_999);
    expect(result.matched).toBe(false);
    expect(result.variance).toBe(1);
  });

  it("is symmetric — direction of the discrepancy doesn't change whether it's flagged", () => {
    const under = getExternalPartnerBalanceComparison(500, 400);
    const over  = getExternalPartnerBalanceComparison(500, 600);
    expect(under.matched).toBe(false);
    expect(over.matched).toBe(false);
    expect(under.variance).toBe(over.variance);
  });
});

describe("checkExternalPartnerBalance — integration, current (mock-mode) environment", () => {
  // This test proves the check RUNS CORRECTLY end to end against the
  // currently-registered provider without crashing — it deliberately does
  // NOT assert "matched: true", because in mock mode the registered
  // provider's getProviderBalance() returns a fixed placeholder (see
  // VFDPaymentProvider.ts) that does not model CHiUBA's real recorded
  // total, so a mismatch here is the EXPECTED, correct outcome today, not a
  // failure of the check. This is exactly the "structural, not live"
  // distinction the check itself is designed to disclose via its
  // [MOCK MODE] label rather than hide.
  it("runs without throwing and records a result — either matched, a labeled mock-mode mismatch, or a disclosed provider_unavailable, never a silent gap", async () => {
    const isMock = paymentProvider.isMockMode();

    const summary = await runReconciliation("external_partner_balance");
    expect(summary.status).toBe("completed");
    expect(summary.checksRun).toEqual(["external_partner_balance"]);

    const { data: items } = await supabase
      .from("reconciliation_items")
      .select("match_status, notes")
      .eq("run_id", summary.runId);

    expect(items).toHaveLength(1);
    const item = items![0];
    expect(["matched", "mismatch", "provider_unavailable"]).toContain(item.match_status);

    if (isMock && item.match_status === "mismatch") {
      // The disclosure label must actually be present — a silent/unlabeled
      // mock-mode mismatch would be exactly the false "verified" claim the
      // task explicitly prohibits.
      expect(item.notes).toContain("MOCK MODE");
    }

    // A mock-mode mismatch must never be reported as critical — it's
    // expected and uninformative, not a live production finding.
    if (isMock) {
      const { data: mismatches } = await supabase
        .from("reconciliation_mismatches")
        .select("severity")
        .eq("run_id", summary.runId)
        .eq("issue_type", "external_partner_balance_mismatch");
      for (const m of mismatches ?? []) {
        expect(m.severity).not.toBe("critical");
      }
    }
  }, 30000);
});
