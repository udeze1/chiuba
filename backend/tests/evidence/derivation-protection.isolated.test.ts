import { describe, it, expect } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { bootEvidence, upSql, downSql, world, type Mutator, type MigKey, legacyContributionWrite } from "./harness";

// Stage 1 / M3 (20261030170000_evidence_derivation_protection): every derivation query in the capture-first triggers now runs inside the block
// that records a capture failure. PGlite = real PostgreSQL engine (single session); the real-cluster counterparts (genuine statement_timeout,
// lock_timeout and parallel sessions) are in ~/chiuba-tools/m3/real_pg_m3.sh and reported in the design document.

const KEYS: MigKey[] = ["M1", "M1b", "M2a", "M2b", "M3"];
const PRE: MigKey[] = ["M1", "M1b", "M2a", "M2b"];
const err = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return e as { code?: string; message: string }; } };
const boot = (keys: MigKey[] = KEYS, mutate?: Mutator) => bootEvidence(keys, mutate);

async function setup(db: PGlite) {
  const w = world(db); const g = await w.group(); const m = await w.member(g); await w.cycle(g, 1); const ob = await w.obligation(g, 1, m, "pending");
  const mkTx = async () => (await w.one<{ id: string }>(`INSERT INTO transactions (transaction_type, status, total_amount, initiated_by) VALUES ('contribution', 'success', 1000, $1) RETURNING id`, [m.userId])).id;
  return { w, g, m, ob, mkTx };
}
const claim = (ob: string, tx: string) => `UPDATE group_cycle_contributions SET transaction_id = '${tx}' WHERE id = '${ob}' AND transaction_id IS NULL`;
const failures = (db: PGlite) => db.query<{ source_table: string; attempted_event: any; sqlstate: string }>(`SELECT source_table, sqlstate, attempted_event FROM evidence_capture_failures ORDER BY id`).then(r => r.rows);

describe("derivation failures are recorded once (capture-first), not raised", () => {
  const cases: Array<{ name: string; rename: string; act: (s: Awaited<ReturnType<typeof setup>>, db: PGlite) => Promise<void>; type: string }> = [
    { name: "schedule lookup (group_cycles)", rename: "group_cycles", type: "payment_claimed",
      act: async (s, db) => { await db.exec(claim(s.ob, await s.mkTx())); } },
    { name: "transaction lookup (transactions)", rename: "transactions", type: "payment_claimed",
      act: async (s, db) => { const tx = await s.mkTx(); await db.exec(`ALTER TABLE transactions RENAME TO transactions_zz`); await db.exec(claim(s.ob, tx)); } },
    { name: "ledger derivation lookup (ledger_entries)", rename: "ledger_entries", type: "paid",
      act: async (s, db) => {
        const tx = await s.mkTx(); await db.exec(claim(s.ob, tx));
        await db.exec(`ALTER TABLE ledger_entries RENAME TO ledger_entries_zz`);
        await legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = 'paid_on_time', paid_at = now() WHERE id = '${s.ob}'`);
      } },
  ];
  for (const c of cases) {
    it(`${c.name}: the business statement SUCCEEDS, exactly one failure row is written, no event, no duplicate`, async () => {
      const db = await boot(); const s = await setup(db);
      if (c.rename === "group_cycles") await db.exec(`ALTER TABLE group_cycles RENAME TO group_cycles_zz`);
      if (c.rename === "ledger_entries" || c.rename === "transactions") { /* renamed inside act() after its own setup */ }
      const before = (await s.w.events(s.ob)).length;
      await c.act(s, db);
      const f = await failures(db);
      expect(f).toHaveLength(1);
      expect(f[0].source_table).toBe("group_cycle_contributions"); expect(f[0].sqlstate).toBe("42P01");
      expect(f[0].attempted_event.obligation_id).toBe(s.ob);
      const after = await s.w.events(s.ob);
      expect(after.filter(e => e.event_type === c.type)).toHaveLength(0);
      expect(after.length - before).toBe(c.type === "paid" ? 1 : 0);                 // the earlier claim in the ledger-lookup case did record its own event
      const row = await s.w.one(`SELECT transaction_id, status FROM group_cycle_contributions WHERE id = $1`, [s.ob]);
      expect(row.transaction_id).not.toBeNull();                                     // the business change stands
      await db.close();
    }, 60_000);
  }

  it("before M3 the same schedule-lookup failure ABORTED the business statement (proves the gap and that the test detects it)", async () => {
    const db = await boot(PRE); const s = await setup(db);
    await db.exec(`ALTER TABLE group_cycles RENAME TO group_cycles_zz`);
    const e = await err(() => db.exec(claim(s.ob, "00000000-0000-0000-0000-000000000000")));
    expect(e).not.toBeNull();
    await db.close();
  }, 60_000);

  it("event-insertion failure and failure-ledger failure keep their earlier behaviour (recorded once; or WARNING only, divergence check as fallback)", async () => {
    let db = await boot(); let s = await setup(db);
    await db.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (event_type <> 'payment_claimed') NOT VALID`);
    await db.exec(claim(s.ob, await s.mkTx()));
    expect(await failures(db)).toHaveLength(1);
    await db.close();
    db = await boot(); s = await setup(db);
    await db.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (event_type <> 'payment_claimed') NOT VALID`);
    await db.exec(`ALTER TABLE public.evidence_capture_failures ADD CONSTRAINT zz_fail2 CHECK (source_table <> 'group_cycle_contributions') NOT VALID`);
    await db.exec(claim(s.ob, await s.mkTx()));
    expect(await failures(db)).toHaveLength(0);
    const run = (await s.w.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await s.w.rows(`SELECT kind FROM evidence_divergence_findings WHERE run_id = $1`, [run])).toEqual([{ kind: "unexplained_divergence" }]);   // the fallback still finds it
    await db.close();
  }, 90_000);
});

describe("cancellations and aborting conditions are never recorded or swallowed", () => {
  // statement timeout and query cancellation both surface as 57014; lock timeout 55P03; deadlock 40P01; serialization 40001; out of memory 53200.
  for (const [name, code] of [["statement timeout / query cancellation", "57014"], ["lock timeout", "55P03"], ["deadlock", "40P01"], ["serialization failure", "40001"], ["out of memory", "53200"], ["administrator shutdown", "57P01"]] as const) {
    it(`${name} (${code}) inside the derivation reaches the caller, rolls the business statement back and writes no failure row`, async () => {
      const db = await boot(); const s = await setup(db);
      await db.exec(`CREATE OR REPLACE FUNCTION public.goe_tracked(r public.group_cycle_contributions) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected' USING ERRCODE = '${code}'; END $$`);
      const tx = await s.mkTx();
      const e = await err(() => db.exec(claim(s.ob, tx)));
      expect(e?.code).toBe(code);
      expect((await s.w.one(`SELECT transaction_id FROM group_cycle_contributions WHERE id = $1`, [s.ob])).transaction_id).toBeNull();
      expect(await failures(db)).toHaveLength(0);
      await db.close();
    }, 60_000);
  }
  it("an unrelated database error in the derivation (a data error) is recorded as a FAILURE, never as a captured event", async () => {
    const db = await boot(); const s = await setup(db);
    await db.exec(`CREATE OR REPLACE FUNCTION public.goe_tracked(r public.group_cycle_contributions) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RETURN to_jsonb(1/0); END $$`);
    await db.exec(claim(s.ob, await s.mkTx()));
    const f = await failures(db); expect(f).toHaveLength(1); expect(f[0].sqlstate).toBe("22012");
    expect((await s.w.events(s.ob)).filter(e => e.event_type === "payment_claimed")).toHaveLength(0);
    await db.close();
  }, 60_000);
  it("the failure-ledger writer also re-raises an aborting condition instead of printing a warning", async () => {
    const db = await boot(); const s = await setup(db);
    await db.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (event_type <> 'payment_claimed') NOT VALID`);
    await db.exec(`CREATE FUNCTION zz_cancel() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'x' USING ERRCODE = '57014'; END $$;
                   CREATE TRIGGER zz_cancel BEFORE INSERT ON public.evidence_capture_failures FOR EACH ROW EXECUTE FUNCTION zz_cancel()`);
    expect((await err(async () => db.exec(claim(s.ob, await s.mkTx()))))?.code).toBe("57014");
    await db.close();
  }, 60_000);
});

describe("fail-closed and business-transaction behaviour", () => {
  it("a derivation failure on a FAIL-CLOSED path (recipient change) raises EV001 and the business UPDATE is rolled back", async () => {
    const db = await boot(); const w = world(db); const g = await w.group(); const a = await w.uuid(); const b = await w.uuid();
    const c = (await w.one<{ id: string }>(`INSERT INTO group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) VALUES ($1, 1, now(), now(), $2, 1, 'collecting') RETURNING id`, [g, a])).id;
    await db.exec(`CREATE OR REPLACE FUNCTION public.gse_cycle_tracked(c public.group_cycles) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'broken lookup'; END $$`);
    const e = await err(() => db.query(`UPDATE group_cycles SET payout_recipient_user_id = $1 WHERE id = $2`, [b, c]));
    expect(e?.code).toBe("EV001");
    expect((await w.one(`SELECT payout_recipient_user_id AS r FROM group_cycles WHERE id = $1`, [c])).r).toBe(a);
    // the same broken lookup on the CAPTURE-FIRST completed status is recorded and the update proceeds
    await db.query(`UPDATE group_cycles SET status = 'completed' WHERE id = $1`, [c]);
    expect((await w.one(`SELECT status FROM group_cycles WHERE id = $1`, [c])).status).toBe("completed");
    expect(await failures(db)).toHaveLength(1);
    await db.close();
  }, 60_000);
  it("a recorded failure is part of the business transaction: if the outer transaction rolls back, the failure row rolls back with it (no claim of preservation)", async () => {
    const db = await boot(); const s = await setup(db);
    await db.exec(`ALTER TABLE group_cycles RENAME TO group_cycles_zz`);
    const tx = await s.mkTx();
    await db.exec(`BEGIN; ${claim(s.ob, tx)}; ROLLBACK;`);
    expect(await failures(db)).toHaveLength(0);
    expect((await s.w.one(`SELECT transaction_id FROM group_cycle_contributions WHERE id = $1`, [s.ob])).transaction_id).toBeNull();
    await db.exec(`BEGIN; ${claim(s.ob, tx)}; COMMIT;`);
    expect(await failures(db)).toHaveLength(1);
    await db.close();
  }, 60_000);
  it("member payout capture: derivation failure is capture-first for payout_recorded and fail-closed (EV001) for a position assignment", async () => {
    const db = await boot(); const w = world(db); const g = await w.group(); const m = await w.member(g);
    await db.exec(`CREATE OR REPLACE FUNCTION public.gse_member_tracked(m public.group_members) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'broken'; END $$`);
    await db.query(`UPDATE group_members SET payout_collected = true, payout_amount = 10 WHERE id = $1`, [m.id]);
    expect(await failures(db)).toHaveLength(1);
    expect((await err(() => db.query(`UPDATE group_members SET payout_position = 4 WHERE id = $1`, [m.id])))?.code).toBe("EV001");
    await db.close();
  }, 60_000);
});

describe("unchanged behaviour", () => {
  const history = async (keys: MigKey[]) => {
    const db = await boot(keys); const s = await setup(db);
    const tx = await s.mkTx(); await db.exec(claim(s.ob, tx));
    await legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = 'paid_on_time', paid_at = now() WHERE id = '${s.ob}'`);
    await db.exec(`UPDATE group_cycle_contributions SET paid_at = paid_at WHERE id = '${s.ob}'`);
    const strip = (e: any) => ({ t: e.event_type, p: e.provenance, f: e.from_status, to: e.to_status, c: Object.keys(e.changes ?? {}).sort(), a: Object.keys(e.after ?? {}).sort(), v: e.detail?.validation });
    const out = (await s.w.events(s.ob)).map(strip); await db.close(); return out;
  };
  it("successful capture is identical before and after M3 (event types, statuses, changed keys, validation)", async () => {
    expect(await history(KEYS)).toEqual(await history(PRE));
  }, 90_000);
  it("function ownership, SECURITY DEFINER, fixed search_path, ACLs and trigger modes are preserved; the helper is not callable by API roles", async () => {
    const db = await boot(); const w = world(db);
    const fns = await w.rows(`SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef, array_to_string(p.proconfig, ',') AS cfg,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x, has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_x
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('goe_capture','gse_capture_cycle','gse_capture_member','evidence_record_failure','evidence_is_abort_condition') ORDER BY 1`);
    expect(fns).toHaveLength(5);
    for (const f of fns) { expect(f.cfg).toBe("search_path=pg_catalog, public, pg_temp"); expect(f.anon_x || f.auth_x || f.svc_x).toBe(false); }
    expect(fns.filter(f => f.prosecdef).map(f => f.proname)).toEqual(["evidence_record_failure", "goe_capture", "gse_capture_cycle", "gse_capture_member"]);
    const modes = Object.fromEntries((await w.rows(`SELECT tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal`)).map(r => [r.tgname, r.tgenabled]));
    for (const t of ["trg_goe_insert", "trg_goe_update", "trg_goe_delete", "trg_gse_cycle_insert", "trg_gse_cycle_update", "trg_gse_cycle_delete", "trg_gse_member_payout"]) expect(modes[t], t).toBe("O");
    for (const t of ["trg_goe_immutable_row", "trg_goe_no_truncate", "trg_gse_immutable_row", "trg_gse_no_truncate"]) expect(modes[t], t).toBe("A");
    await db.close();
  }, 60_000);
  it("M3 is idempotent, touches no row, and its rollback restores the earlier bodies exactly", async () => {
    const db = await boot(); const s = await setup(db); await db.exec(claim(s.ob, await s.mkTx()));
    const n = (await s.w.events(s.ob)).length;
    await db.exec(upSql("M3")); expect((await s.w.events(s.ob)).length).toBe(n);
    const body = async () => (await s.w.rows(`SELECT proname, md5(prosrc) AS h FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('goe_capture','gse_capture_cycle','gse_capture_member','evidence_record_failure') ORDER BY 1`));
    const m3 = await body();
    await db.exec(downSql("M3"));
    const pre = await body();
    expect(pre).not.toEqual(m3);
    const ref = await boot(PRE); const refBodies = await world(ref).rows(`SELECT proname, md5(prosrc) AS h FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('goe_capture','gse_capture_cycle','gse_capture_member','evidence_record_failure') ORDER BY 1`);
    expect(pre).toEqual(refBodies);
    expect(await s.w.count(`SELECT count(*) AS c FROM pg_proc WHERE proname = 'evidence_is_abort_condition'`)).toBe(0);
    expect((await s.w.events(s.ob)).length).toBe(n);
    await db.exec(upSql("M3"));
    await ref.close(); await db.close();
  }, 90_000);
});

describe("mutation checks: deliberately broken M3 variants are detected", () => {
  const probe = async (mutate?: Mutator) => {
    const out: Record<string, boolean> = {};
    let db = await boot(KEYS, mutate); let s = await setup(db);
    await db.exec(`ALTER TABLE group_cycles RENAME TO group_cycles_zz`);
    await db.close();
    db = await boot(KEYS, mutate); s = await setup(db); await db.exec(`ALTER TABLE group_cycles RENAME TO group_cycles_zz`);
    const tx = await s.mkTx(); const e1 = await err(() => db.exec(claim(s.ob, tx)));
    out.derivationRecorded = e1 === null && (await failures(db)).length === 1;
    await db.close();
    for (const [key, code] of [["cancelReraised", "55P03"], ["adminReraised", "57P01"]] as const) {
      db = await boot(KEYS, mutate); s = await setup(db);
      await db.exec(`CREATE OR REPLACE FUNCTION public.goe_tracked(r public.group_cycle_contributions) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'x' USING ERRCODE = '${code}'; END $$`);
      const e2 = await err(async () => db.exec(claim(s.ob, await s.mkTx())));
      out[key] = e2?.code === code && (await failures(db)).length === 0;
      await db.close();
    }
    return out;
  };
  it("baseline M3 passes both probes", async () => { expect(await probe()).toEqual({ derivationRecorded: true, cancelReraised: true, adminReraised: true }); }, 120_000);
  it("derivation moved back outside the block is detected", async () => {
    const mutate: Mutator = (k, sql) => k === "M3" ? sql.replace("  BEGIN\n  IF TG_OP = 'INSERT' THEN\n    r := NEW; v_old := NULL;", "  IF TG_OP = 'INSERT' THEN\n    r := NEW; v_old := NULL;").replace("    INSERT INTO public.group_obligation_events\n      (obligation_id", "  BEGIN\n    INSERT INTO public.group_obligation_events\n      (obligation_id") : sql;
    expect((await probe(mutate)).derivationRecorded).toBe(false);
  }, 120_000);
  it("an abort-condition helper that never fires (cancellations and shutdowns recorded as failures) is detected", async () => {
    const mutate: Mutator = (k, sql) => k === "M3" ? sql.replace("SELECT p_sqlstate IN ('55P03', '25P03', '25P04') OR p_sqlstate LIKE '40%' OR p_sqlstate LIKE '53%' OR p_sqlstate LIKE '57%'", "SELECT false") : sql;
    const r = await probe(mutate); expect(r.cancelReraised).toBe(false); expect(r.adminReraised).toBe(false);
  }, 180_000);
  it("a helper that misses lock timeout (55P03) is detected", async () => {
    const mutate: Mutator = (k, sql) => k === "M3" ? sql.replace("p_sqlstate IN ('55P03', ", "p_sqlstate IN (") : sql;
    expect((await probe(mutate)).cancelReraised).toBe(false);
  }, 180_000);
  it("a helper that misses the operator-intervention class (57P01 administrator shutdown) is detected", async () => {
    const mutate: Mutator = (k, sql) => k === "M3" ? sql.replace(" OR p_sqlstate LIKE '57%'", "") : sql;
    expect((await probe(mutate)).adminReraised).toBe(false);
  }, 180_000);
});
