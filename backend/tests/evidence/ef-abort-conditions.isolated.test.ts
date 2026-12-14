import { describe, it, expect } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { bootEvidence, downSql, upSql, world, type Mutator, type MigKey } from "./harness";

// Stage 1 / M4 (20261031100000_evidence_ef_abort_conditions): the FAIL-CLOSED Emergency Fund capture functions keep the original error for
// cancellations, timeouts, resource and shutdown conditions (still aborting and rolling back), and raise EV001 only for ordinary failures.
// Real PostgreSQL engine (PGlite); genuine timeouts/cancellation on a real cluster are in ~/chiuba-tools/s1repl/rpc_failclosed.sh (design doc §15.3).

const KEYS: MigKey[] = ["M1", "M1b", "M3", "M4"];
const err = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return e as { code?: string; message: string }; } };

async function debtInsert(db: PGlite, injectCode?: string) {
  const w = world(db); const g = await w.group(); const m = await w.member(g); await w.cycle(g, 1); const ob = await w.obligation(g, 1, m, "missed");
  if (injectCode) await db.exec(`CREATE FUNCTION zz_inject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected' USING ERRCODE = '${injectCode}'; END $$;
      CREATE TRIGGER zz_inject BEFORE INSERT ON public.group_obligation_events FOR EACH ROW WHEN (NEW.event_type = 'ef_debt_opened') EXECUTE FUNCTION zz_inject()`);
  const e = await err(() => db.query(`INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount) VALUES ($1, 1, $2, $3, $4, $5, 5000)`, [g, m.id, m.userId, ob, crypto.randomUUID()]));
  return { e, rows: await w.count(`SELECT count(*) AS c FROM group_emergency_fund_debts`), failures: await w.count(`SELECT count(*) AS c FROM evidence_capture_failures`) };
}

describe("fail-closed EF capture: error classes", () => {
  for (const code of ["53200", "57P01", "40P01", "40001", "55P03", "57014"]) {
    it(`${code} keeps its own error, aborts the statement (no debt row) and writes no failure row`, async () => {
      const db = await bootEvidence(KEYS);
      const r = await debtInsert(db, code);
      expect(r.e?.code).toBe(code); expect(r.rows).toBe(0); expect(r.failures).toBe(0);
      await db.close();
    }, 60_000);
  }
  it("an ordinary failure is still EV001 and the statement is still rolled back", async () => {
    const db = await bootEvidence(KEYS);
    const r = await debtInsert(db, "XX000");
    expect(r.e?.code).toBe("EV001"); expect(r.rows).toBe(0);
    await db.close();
  }, 60_000);
  it("without M4 (M1b alone) a resource error is relabelled EV001 -- the behaviour M4 corrects", async () => {
    const db = await bootEvidence(["M1", "M1b", "M3"]);
    const r = await debtInsert(db, "53200");
    expect(r.e?.code).toBe("EV001");
    await db.close();
  }, 60_000);
  it("rollback restores the M1b bodies exactly; re-apply works; ownership, search_path and ACLs are unchanged", async () => {
    const db = await bootEvidence(KEYS); const w = world(db);
    const body = () => w.rows(`SELECT proname, md5(prosrc) AS h, prosecdef, array_to_string(proconfig, ',') AS cfg, has_function_privilege('service_role', oid, 'EXECUTE') AS svc FROM pg_proc WHERE proname IN ('goe_ef_capture_debt','goe_ef_capture_repayment') ORDER BY 1`);
    const m4 = await body(); await db.exec(downSql("M4")); const m1b = await body();
    const ref = await bootEvidence(["M1", "M1b", "M3"]); const refBody = await world(ref).rows(`SELECT proname, md5(prosrc) AS h, prosecdef, array_to_string(proconfig, ',') AS cfg, has_function_privilege('service_role', oid, 'EXECUTE') AS svc FROM pg_proc WHERE proname IN ('goe_ef_capture_debt','goe_ef_capture_repayment') ORDER BY 1`);
    expect(m1b).toEqual(refBody); expect(m4.map(r => r.h)).not.toEqual(m1b.map(r => r.h));
    for (const r of m4) { expect(r.prosecdef).toBe(true); expect(r.cfg).toBe("search_path=pg_catalog, public, pg_temp"); expect(r.svc).toBe(false); }
    await db.exec(upSql("M4")); expect(await body()).toEqual(m4);
    await ref.close(); await db.close();
  }, 90_000);
  it("mutation: a helper that never fires (resource errors relabelled again) is detected", async () => {
    const mutate: Mutator = (k, sql) => k === "M3" ? sql.replace("SELECT p_sqlstate IN ('55P03', '25P03', '25P04') OR p_sqlstate LIKE '40%' OR p_sqlstate LIKE '53%' OR p_sqlstate LIKE '57%'", "SELECT false") : sql;
    const db = await bootEvidence(KEYS, mutate);
    const r = await debtInsert(db, "53200");
    expect(r.e?.code).toBe("EV001");           // the safeguard is gone, and the test above (53200 -> 53200) would fail on this build
    await db.close();
  }, 60_000);
});
