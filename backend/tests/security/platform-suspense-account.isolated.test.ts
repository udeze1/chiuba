import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ISOLATED: no database. TEXT ANALYSIS of the PROPOSED suspense-account migration (supabase/proposed/20261116130000_platform_suspense_account.sql) and its rollback. It states what the SQL says; the behaviour on real PostgreSQL
// (fresh creation, idempotence, no change on a database that already has the account, collision refusal, rollback) was tested on disposable databases: docs/evidence/money_movement_closure/financial_integrity_verification_2026-11-16/results/suspense_tests.txt.
const ROOT = path.join(__dirname, "..", "..", "..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase", "proposed", "20261116130000_platform_suspense_account.sql"), "utf8").replace(/\r\n/g, "\n");   // R-01 (Day 106): a clean git checkout on Windows converts text files to CRLF; the SQL is normalised to LF before the LF-based pattern checks.
const DOWN = fs.readFileSync(path.join(ROOT, "supabase", "proposed", "20261116130000_platform_suspense_account.down.sql"), "utf8").replace(/\r\n/g, "\n");
const code = (s: string) => s.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").replace(/\s+/g, " ");
const C = code(SQL), D = code(DOWN);

describe("creation is idempotent, empty, system-owned and never alters an existing account", () => {
  it("inserts only when NO suspense account of any status exists, and the only INSERT is into accounts", () => {
    expect(C).toMatch(/SELECT count\(\*\) INTO v_existing FROM public\.accounts WHERE account_type = 'suspense'; IF v_existing = 0 THEN/);
    expect([...C.matchAll(/INSERT INTO/g)]).toHaveLength(1);
    expect(C).toMatch(/INSERT INTO public\.accounts \(account_number, account_type, owner_type, owner_id, balance, currency, account_status, label\) VALUES \('0000000001', 'suspense', 'system', NULL, 0, 'NGN', 'active',/);
  });
  it("never updates, deletes or relabels an existing row", () => {
    expect(C).not.toMatch(/\bUPDATE\b|\bDELETE\b|\bTRUNCATE\b|ON CONFLICT/i);
    expect(C).toMatch(/nothing created or changed/);
  });
  it("refuses (raises, rolling the whole migration back) if account number 0000000001 belongs to another type", () => {
    expect(C).toMatch(/IF v_taken IS NOT NULL THEN RAISE EXCEPTION 'cannot create the suspense account: account number 0000000001 is already used/);
  });
  it("starts at balance 0 (no customer or company fund is created) and creates no other account type", () => {
    expect(C).not.toMatch(/'chiuba_operating'|'mfb_mirror'|'user_main'|'group_pool'|balance[^;]{0,20}[1-9]\d{2,}/);
  });
});

describe("exactly one ACTIVE suspense account is enforced by the database", () => {
  it("a partial unique index on active suspense accounts, created idempotently", () => {
    expect(C).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS accounts_one_active_suspense ON public\.accounts \(account_type\) WHERE account_type = 'suspense' AND account_status = 'active'/);
  });
});

describe("scope and rollback safety", () => {
  it("one transaction with a lock timeout; touches nothing else", () => {
    expect(C).toMatch(/^ ?BEGIN; SET LOCAL lock_timeout = '5s';/); expect(C).toMatch(/COMMIT; ?$/);
    expect(C).not.toMatch(/GRANT|REVOKE|CREATE (TRIGGER|FUNCTION)|ALTER TABLE|ledger_entries/i);
  });
  it("the rollback deletes ONLY an unused account this migration created (same number, label and balance 0; no ledger entry; no referencing transaction) and never any other", () => {
    expect(D).toMatch(/account_type = 'suspense' AND account_number = '0000000001' AND balance = 0 AND label = 'CHiUBA Suspense Account \(unmatched inbound credits\)'/);
    expect(D).toMatch(/IF v_used > 0 THEN RAISE NOTICE 'the suspense account has activity/);
    expect([...D.matchAll(/DELETE FROM/g)]).toHaveLength(1);
    expect(D).toMatch(/DELETE FROM public\.accounts WHERE id = v_id/);
  });
});
