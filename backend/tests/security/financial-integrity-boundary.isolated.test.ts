import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ISOLATED: no database, no network. TEXT ANALYSIS of the privilege-boundary migration and its rollback: what they STATE. It does NOT show how PostgreSQL behaves once the migration is applied; that is
// tests/security/financial-integrity-boundary.live.test.ts (disposable local database only), and it is NOT evidence that Chiuba-dev or production has the change.
const ROOT = path.join(__dirname, "..", "..", "..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase", "proposed", "20261116120000_financial_integrity_privilege_boundary.sql"), "utf8").replace(/\r\n/g, "\n");   // R-01 (Day 106): a clean git checkout on Windows converts text files to CRLF; the SQL is normalised to LF before the LF-based pattern checks.
const DOWN = fs.readFileSync(path.join(ROOT, "supabase", "proposed", "20261116120000_financial_integrity_privilege_boundary.down.sql"), "utf8").replace(/\r\n/g, "\n");
const code = (s: string) => s.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").replace(/\s+/g, " ");
const CODE = code(SQL), DCODE = code(DOWN);

describe("service_role privileges on the three financial tables", () => {
  it("accounts: SELECT plus UPDATE of account_status and updated_at ONLY; nothing else is granted", () => {
    expect(CODE).toMatch(/REVOKE ALL ON public\.accounts FROM PUBLIC, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/GRANT SELECT ON public\.accounts TO service_role;/);
    expect(CODE).toMatch(/GRANT UPDATE \(account_status, updated_at\) ON public\.accounts TO service_role;/);
    const grants = [...CODE.matchAll(/GRANT [^;]*ON public\.accounts TO service_role;/g)].map((m) => m[0]);
    expect(grants).toHaveLength(2);                                                                  // no INSERT, DELETE, TRUNCATE, table-level UPDATE or ALL
    expect(CODE).not.toMatch(/GRANT (ALL|INSERT|DELETE|TRUNCATE)[^;]*ON public\.accounts/i);
    expect(CODE).not.toMatch(/GRANT UPDATE ON public\.accounts/i);                                   // no table-level UPDATE, so balance can never be written
    expect(CODE).not.toMatch(/GRANT UPDATE \([^)]*balance[^)]*\)/i);
  });
  it("ledger_entries: read only (every row is written by a SECURITY DEFINER posting function)", () => {
    expect(CODE).toMatch(/REVOKE ALL ON public\.ledger_entries FROM PUBLIC, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/GRANT SELECT ON public\.ledger_entries TO service_role;/);
    expect([...CODE.matchAll(/GRANT [^;]*ON public\.ledger_entries TO service_role;/g)]).toHaveLength(1);
  });
  it("audit_logs: append-only for the credential (SELECT and INSERT; never UPDATE, DELETE or TRUNCATE)", () => {
    expect(CODE).toMatch(/REVOKE ALL ON public\.audit_logs FROM PUBLIC, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/GRANT SELECT, INSERT ON public\.audit_logs TO service_role;/);
    expect([...CODE.matchAll(/GRANT [^;]*ON public\.audit_logs TO service_role;/g)]).toHaveLength(1);
  });
  it("only these three tables' privileges are changed (no global privilege sweep, no default-privilege change, no function re-grant)", () => {
    expect(CODE).not.toMatch(/ALTER DEFAULT PRIVILEGES/i);
    expect(CODE).not.toMatch(/ON ALL (TABLES|FUNCTIONS|SEQUENCES)/i);
    const touched = new Set([...CODE.matchAll(/(?:REVOKE|GRANT) [^;]*? ON (?:TABLE )?(public\.[a-z_]+)/gi)].map((m) => m[1]));
    expect([...touched].sort()).toEqual(["public.accounts", "public.audit_logs", "public.ledger_entries"]);
  });
});

describe("second layer: triggers that hold even for the database owner", () => {
  it("TRUNCATE (and so TRUNCATE ... CASCADE) of ledger_entries and accounts is refused by a statement-level trigger", () => {
    expect(CODE).toMatch(/CREATE TRIGGER trg_ledger_no_truncate BEFORE TRUNCATE ON public\.ledger_entries FOR EACH STATEMENT/);
    expect(CODE).toMatch(/CREATE TRIGGER trg_accounts_no_truncate BEFORE TRUNCATE ON public\.accounts FOR EACH STATEMENT/);
    expect(CODE).toMatch(/RAISE EXCEPTION 'TRUNCATE of %\.% is not permitted/);
  });
  it("a balance can change only if the account's latest ledger entry carries the new balance (checked at COMMIT, deferred, only when the balance actually changes)", () => {
    expect(CODE).toMatch(/CREATE CONSTRAINT TRIGGER trg_accounts_balance_matches_ledger AFTER UPDATE OF balance ON public\.accounts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN \(OLD\.balance IS DISTINCT FROM NEW\.balance\)/);
    expect(CODE).toMatch(/e\.created_at = v_last AND e\.balance_after = NEW\.balance/);
    expect(CODE).toMatch(/the ledger holds no entry for it/);
  });
  it("an account is born empty (balance 0): money can only enter through a ledger posting", () => {
    expect(CODE).toMatch(/CREATE TRIGGER trg_accounts_born_empty BEFORE INSERT ON public\.accounts FOR EACH ROW/);
    expect(CODE).toMatch(/IF NEW\.balance IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'a new account must start with balance 0/);
  });
  it("the new helper and trigger functions are closed to every API role", () => {
    for (const f of ["block_financial_truncate()", "assert_balance_matches_ledger()", "assert_new_account_is_empty()"]) expect(CODE).toContain(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated, service_role;`);
    expect(CODE).not.toMatch(/GRANT EXECUTE/i);
  });
  it("the balance-check function is SECURITY DEFINER with a pinned search path (it reads the ledger regardless of who commits)", () => {
    expect(CODE).toMatch(/FUNCTION public\.assert_balance_matches_ledger\(\) RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public/);
  });
});

describe("scope discipline and safety", () => {
  it("touches no financial data: no INSERT, UPDATE, DELETE or TRUNCATE statement appears outside trigger bodies, and the existing posting, immutability and idempotency objects are not redefined", () => {
    const outside = CODE.replace(/\$fn\$.*?\$fn\$/g, " ");
    expect(outside).not.toMatch(/\b(INSERT INTO|UPDATE public|DELETE FROM|TRUNCATE public)\b/i);
    for (const forbidden of ["process_ledger_credit", "process_ledger_debit", "process_wallet_transfer", "process_platform_expense", "prevent_ledger_mutation", "audit_block_mutation", "ledger_entries_no_duplicate_posting"]) expect(CODE, forbidden).not.toMatch(new RegExp(`(CREATE|ALTER|DROP)[^;]*${forbidden}`, "i"));
  });
  it("runs in one transaction with a lock timeout, and does not touch the operating-funds objects", () => {
    expect(CODE).toMatch(/^ ?BEGIN; SET LOCAL lock_timeout = '5s';/);
    expect(CODE).toMatch(/COMMIT; ?$/);
    expect(CODE).not.toMatch(/operating_(funding|governance|policy)/);
  });
  it("the rollback changes only privileges, triggers and the three helper functions, and states plainly that it re-opens the vulnerability", () => {
    for (const x of ["DROP TRIGGER IF EXISTS trg_accounts_born_empty", "DROP TRIGGER IF EXISTS trg_accounts_balance_matches_ledger", "DROP TRIGGER IF EXISTS trg_accounts_no_truncate", "DROP TRIGGER IF EXISTS trg_ledger_no_truncate", "DROP FUNCTION IF EXISTS public.assert_new_account_is_empty()", "DROP FUNCTION IF EXISTS public.assert_balance_matches_ledger()", "DROP FUNCTION IF EXISTS public.block_financial_truncate()", "GRANT ALL ON public.accounts TO service_role", "GRANT ALL ON public.ledger_entries TO service_role", "GRANT ALL ON public.audit_logs TO service_role"]) expect(DCODE, x).toContain(x);
    expect(DCODE).not.toMatch(/\b(INSERT INTO|UPDATE public|DELETE FROM|TRUNCATE public)\b/i);
    expect(DOWN).toMatch(/RE-OPENS the vulnerability/);
    // exact restoration: REVOKE ALL first (it also clears the column-level grants the migration created on accounts), then GRANT ALL: verified on PostgreSQL to leave 0 differences from the pre-migration catalog
    for (const t of ["accounts", "ledger_entries", "audit_logs"]) expect(DCODE.indexOf(`REVOKE ALL ON public.${t} FROM service_role`), t).toBeGreaterThan(-1);
    for (const t of ["accounts", "ledger_entries", "audit_logs"]) expect(DCODE.indexOf(`REVOKE ALL ON public.${t} FROM service_role`), t).toBeLessThan(DCODE.indexOf(`GRANT ALL ON public.${t} TO service_role`));
  });
  it("the only direct account mutations the backend performs are the two admin status changes (an inventory guard: a new direct write must be a conscious decision)", () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const direct: { file: string; verb: string; arg: string }[] = [];
    for (const f of walk(path.join(ROOT, "backend", "src")).filter((x) => x.endsWith(".ts"))) {
      for (const m of fs.readFileSync(f, "utf8").matchAll(/from\(["'](accounts|ledger_entries)["']\)\s*\.(update|insert|delete|upsert)\(([^)]*)\)/g)) direct.push({ file: `${path.basename(f)}:${m[1]}`, verb: m[2], arg: m[3] });
    }
    expect(direct.map((d) => `${d.file}.${d.verb}`).sort()).toEqual([]);   // R-01 (Day 106): D1 moved the two admin status changes into the set_account_status database function (one transaction with the audit row), so the backend now performs NO direct account mutation; a new direct write must still be a conscious decision.
    // (previously the inventory was ["admin.ts:accounts.update", "admin.ts:accounts.update"]; ledger_entries is still never written directly)
    for (const d of direct) expect(d.arg).toMatch(/account_status/);
  });
});
