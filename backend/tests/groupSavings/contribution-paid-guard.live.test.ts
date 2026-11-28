import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { testDb } from "../helpers/targetDb";

// Pillar 3: a paid contribution must carry its transaction. Proves the PROPOSED trigger 20261130100000 on a DISPOSABLE database only.
// Every scenario runs inside one transaction that is ROLLED BACK (the result travels in the error text), so the database is left untouched.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e).replace(/\r/g, ""); } };
const TRG = "trg_contribution_paid_requires_transaction";

// shared fixture prologue: one group, one member, a helper to create contribution transactions
const PROLOGUE = `
DECLARE g uuid := gen_random_uuid(); u uuid; m uuid; r text := ''; ok boolean; t1 uuid; t2 uuid; t3 uuid; t4 uuid; t5 uuid; t6 uuid; t7 uuid; t8 uuid; u2 uuid; h0 text; h1 text; bal0 numeric; led0 bigint; n int;
BEGIN
  SELECT id INTO u FROM auth.users LIMIT 1; SELECT id INTO u2 FROM auth.users WHERE id <> u LIMIT 1;
  INSERT INTO groups (id,name,created_by,contribution_amount,contribution_frequency,start_date) VALUES (g,'ZZ_P3_TEST',u,1000,'weekly',current_date);
  INSERT INTO group_members (group_id,user_id) VALUES (g,u) RETURNING id INTO m;
  SELECT COALESCE(sum(balance),0) INTO bal0 FROM accounts; SELECT count(*) INTO led0 FROM ledger_entries;
`;
const mk = (v: string, st: string, cycle: number, type = "contribution", who = "u") => `${v} := gen_random_uuid(); INSERT INTO transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) VALUES (${v}, 'P3-' || ${v}::text, '${type}', '${st}', 1000, 'NGN', ${who}, jsonb_build_object('group_id', g::text, 'cycle', ${cycle}));`;
const row = (cycle: number, status: string, txn = "NULL") => `INSERT INTO group_cycle_contributions (group_id,cycle_number,member_id,user_id,status,transaction_id) VALUES (g,${cycle},m,u,'${status}',${txn});`;
const attempt = (label: string, stmt: string) => `BEGIN ${stmt} r := r || '${label}=accepted;'; EXCEPTION WHEN OTHERS THEN r := r || '${label}=refused;'; END;`;

const GUARD_SCENARIOS = `DO $t$ ${PROLOGUE}
  ${mk("t1", "pending", 5)} ${mk("t2", "success", 7)} ${mk("t3", "success", 8)} ${mk("t4", "failed", 10)} ${mk("t5", "success", 11, "deposit")} ${mk("t6", "success", 12, "contribution", "u2")} ${mk("t7", "success", 99)} ${mk("t8", "success", 14)}
  -- legacy violating rows (inserted with the guard switched off inside this rolled-back transaction, as they exist on Chiuba-dev)
  EXECUTE 'ALTER TABLE public.group_cycle_contributions DISABLE TRIGGER ${TRG}';
  ${row(1, "paid_on_time")} ${row(2, "recovered")}
  EXECUTE 'ALTER TABLE public.group_cycle_contributions ENABLE TRIGGER ${TRG}';
  SELECT md5(string_agg(id::text||status||coalesce(paid_at::text,'')||coalesce(transaction_id::text,''), ',' ORDER BY cycle_number)) INTO h0 FROM group_cycle_contributions WHERE group_id=g AND cycle_number IN (1,2);
  -- new invalid writes are refused
  ${attempt("insert_paid_no_txn", row(3, "paid_on_time"))}
  ${attempt("insert_paid_late_no_txn", row(31, "paid_late"))}
  ${row(4, "pending")}
  ${attempt("update_pending_to_paid_no_txn", "UPDATE group_cycle_contributions SET status='paid_on_time', paid_at=now() WHERE group_id=g AND cycle_number=4;")}
  -- the real route sequence: claim while pending, then ONE write of status + paid_at + transaction_id
  ${row(5, "pending")}
  ${attempt("route_claim", "UPDATE group_cycle_contributions SET transaction_id=t1 WHERE group_id=g AND cycle_number=5 AND transaction_id IS NULL;")}
  ${attempt("route_paid_write", "UPDATE group_cycle_contributions SET status='paid_on_time', paid_at=now(), transaction_id=t1 WHERE group_id=g AND cycle_number=5;")}
  -- retry of the identical paid write, and a second row for the same member and cycle
  ${attempt("retry_same_paid_write", "UPDATE group_cycle_contributions SET status='paid_on_time', paid_at=now(), transaction_id=t1 WHERE group_id=g AND cycle_number=5;")}
  ${attempt("duplicate_member_cycle", row(5, "pending"))}
  -- recovery job: a claimed row whose transaction succeeded is marked paid (status and paid_at only; the claim is already there)
  ${row(7, "pending", "t2")}
  ${attempt("recovery_job_marks_paid", "UPDATE group_cycle_contributions SET status='paid_late', paid_at=now() WHERE group_id=g AND cycle_number=7 AND status='pending';")}
  -- reconciliation: a MISSED row whose claimed transaction later succeeded becomes recovered
  ${row(8, "missed", "t3")}
  ${attempt("reconciliation_missed_to_recovered", "UPDATE group_cycle_contributions SET status='recovered', paid_at=now() WHERE group_id=g AND cycle_number=8 AND transaction_id=t3 AND status IN ('pending','missed');")}
  ${row(9, "missed")}
  ${attempt("missed_to_paid_without_claim", "UPDATE group_cycle_contributions SET status='paid_late', paid_at=now() WHERE group_id=g AND cycle_number=9;")}
  -- releasing the claim of a FAILED attempt (route cleanup, stale-claim release, reconciliation releaseClaim) keeps working; releasing a PAID row's claim is refused
  ${row(10, "pending", "t4")}
  ${attempt("release_failed_claim", "UPDATE group_cycle_contributions SET transaction_id=NULL WHERE group_id=g AND cycle_number=10 AND transaction_id=t4;")}
  ${attempt("release_paid_claim", "UPDATE group_cycle_contributions SET transaction_id=NULL WHERE group_id=g AND cycle_number=5 AND transaction_id=t1;")}
  -- the link is verified, not only present: a transaction of the wrong type, another member's, another cycle's, or one already claimed by another row is refused
  ${attempt("paid_with_wrong_type_txn", row(11, "paid_on_time", "t5"))}
  ${attempt("paid_with_other_members_txn", row(12, "paid_on_time", "t6"))}
  ${attempt("paid_with_other_cycles_txn", row(13, "paid_on_time", "t7"))}
  ${row(16, "pending", "t8")}
  ${attempt("paid_with_txn_claimed_by_another_row", row(14, "paid_on_time", "t8"))}
  ${attempt("paid_with_nonexistent_txn", row(15, "paid_on_time", "gen_random_uuid()"))}
  -- the cycle-opening upsert may re-run on an existing row
  ${attempt("reopen_cycle_upsert", "INSERT INTO group_cycle_contributions (group_id,cycle_number,member_id,user_id,status) VALUES (g,7,m,u,'pending') ON CONFLICT (group_id,cycle_number,member_id) DO UPDATE SET status='pending', user_id=EXCLUDED.user_id;")}
  -- legacy rows: other columns stay updatable, no status or claim change is possible without a transaction, and nothing is rewritten by the guard
  ${attempt("legacy_touch_updated_at_and_ef_claim", "UPDATE group_cycle_contributions SET updated_at=now(), ef_coverage_claimed_at=now() WHERE group_id=g AND cycle_number IN (1,2);")}
  ${attempt("legacy_status_change_no_txn", "UPDATE group_cycle_contributions SET status='paid_late' WHERE group_id=g AND cycle_number=1;")}
  SELECT md5(string_agg(id::text||status||coalesce(paid_at::text,'')||coalesce(transaction_id::text,''), ',' ORDER BY cycle_number)) INTO h1 FROM group_cycle_contributions WHERE group_id=g AND cycle_number IN (1,2);
  r := r || 'legacy_status_paid_at_txn_unchanged=' || (h0 = h1) || ';';
  ${attempt("legacy_delete", "DELETE FROM group_cycle_contributions WHERE group_id=g AND cycle_number=2;")}
  r := r || 'guard_wrote_no_balance_or_ledger=' || ((SELECT COALESCE(sum(balance),0) FROM accounts) = bal0 AND (SELECT count(*) FROM ledger_entries) = led0) || ';';
  RAISE EXCEPTION 'P3 %', r;
END $t$`;

// the alternative that was rejected: a NOT VALID check. Measured, not assumed.
const CHECK_EXPERIMENT = `DO $t$ ${PROLOGUE}
  EXECUTE 'ALTER TABLE public.group_cycle_contributions DISABLE TRIGGER ${TRG}';
  ${row(1, "paid_on_time")}
  EXECUTE 'ALTER TABLE public.group_cycle_contributions ADD CONSTRAINT p3_paid_needs_txn CHECK (status NOT IN (''paid_early'',''paid_on_time'',''paid_late'',''recovered'') OR transaction_id IS NOT NULL) NOT VALID';
  ${attempt("check_legacy_touch_updated_at", "UPDATE group_cycle_contributions SET updated_at=now() WHERE group_id=g AND cycle_number=1;")}
  ${attempt("check_insert_paid_no_txn", row(2, "paid_on_time"))}
  BEGIN EXECUTE 'ALTER TABLE public.group_cycle_contributions VALIDATE CONSTRAINT p3_paid_needs_txn'; r := r || 'check_validate=accepted;'; EXCEPTION WHEN OTHERS THEN r := r || 'check_validate=refused;'; END;
  RAISE EXCEPTION 'P3C %', r;
END $t$`;

d("Pillar 3: a paid contribution requires its transaction (proposed trigger 20261130100000, disposable database)", () => {
  it("P0 PRECONDITION: the proposed guard is installed on this disposable database and the existing status check is unchanged", () => {
    expect(sql(`select count(*) from pg_trigger where tgname='${TRG}' and not tgisinternal`)).toBe("1");
    expect(sql("select count(*) from pg_constraint where conrelid='public.group_cycle_contributions'::regclass and conname='group_cycle_contributions_status_check'")).toBe("1");
  });

  it("P1 scenario matrix (rolled back): new invalid paid writes are refused; every real write path still works; legacy rows are untouched; no balance or ledger change", () => {
    const before = sql("select (select count(*) from group_cycle_contributions)||'/'||(select count(*) from transactions)||'/'||(select count(*) from ledger_entries)");
    const out = sqlFails(GUARD_SCENARIOS); const line = (out.match(/P3 ([^\n]*)/) ?? [])[1] ?? out;
    expect(line, out.slice(0, 500)).toBe([
      "insert_paid_no_txn=refused", "insert_paid_late_no_txn=refused", "update_pending_to_paid_no_txn=refused",
      "route_claim=accepted", "route_paid_write=accepted", "retry_same_paid_write=accepted", "duplicate_member_cycle=refused",
      "recovery_job_marks_paid=accepted", "reconciliation_missed_to_recovered=accepted", "missed_to_paid_without_claim=refused",
      "release_failed_claim=accepted", "release_paid_claim=refused", "paid_with_wrong_type_txn=refused", "paid_with_other_members_txn=refused", "paid_with_other_cycles_txn=refused", "paid_with_txn_claimed_by_another_row=refused", "paid_with_nonexistent_txn=refused", "reopen_cycle_upsert=accepted",
      "legacy_touch_updated_at_and_ef_claim=accepted", "legacy_status_change_no_txn=refused",
      "legacy_status_paid_at_txn_unchanged=true", "legacy_delete=accepted", "guard_wrote_no_balance_or_ledger=true", "",
    ].join(";"));
    expect(sql("select (select count(*) from group_cycle_contributions)||'/'||(select count(*) from transactions)||'/'||(select count(*) from ledger_entries)")).toBe(before);
  });

  it("P2 why not a NOT VALID check (measured): it refuses new paid rows but ALSO refuses any unrelated update of a legacy row, and it can never be validated while legacy rows exist", () => {
    const out = sqlFails(CHECK_EXPERIMENT); const line = (out.match(/P3C ([^\n]*)/) ?? [])[1] ?? out;
    expect(line, out.slice(0, 500)).toBe("check_legacy_touch_updated_at=refused;check_insert_paid_no_txn=refused;check_validate=refused;");
  });
  it("P3 no money-movement function writes contribution rows: refunds, chargebacks, reversals and the ledger functions never touch group_cycle_contributions, so they cannot trip or bypass the guard (OW-84 relevance)", () => {
    const names = sql("select string_agg(proname, ',' order by proname) from pg_proc where pronamespace='public'::regnamespace and prosrc ilike '%group_cycle_contributions%'");
    expect(names, "only evidence, report and the guard itself reference the table").toBe("evidence_check_obligations,evidence_note_obligation_divergence,financial_integrity_report,goe_capture,group_cycle_contributions_paid_requires_transaction,ops_group_summary");
    for (const f of ["process_chargeback_refund", "post_reversal_credit", "post_operating_credit", "process_ledger_credit", "process_ledger_debit", "process_wallet_transfer"]) {
      expect(sql(`select count(*) from pg_proc where proname='${f}' and prosrc ilike '%group_cycle_contributions%'`), f).toBe("0");
    }
  });
});
