import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { bootEvidence, world } from "./harness";

// EV001 caller review: what the database tells the contribution route (backend/src/routes/groups.ts, atomic claim
// `UPDATE group_cycle_contributions SET transaction_id = $tx WHERE id = $id AND transaction_id IS NULL AND status IN ('pending','missed')`)
// in each situation. Characterises CURRENT behaviour of the installed Stage 1 migration; changes nothing. Real PostgreSQL engine (PGlite).

const CLAIM = `UPDATE group_cycle_contributions SET transaction_id = $2, updated_at = now() WHERE id = $1 AND transaction_id IS NULL AND status IN ('pending','missed') RETURNING id`;
const err = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return e as { code?: string; message: string }; } };

describe("contribution claim: what the database reports to the caller", () => {
  let db: PGlite; let w: ReturnType<typeof world>; let ob: string; let tx: string;
  beforeEach(async () => {
    db = await bootEvidence(["M1"]); w = world(db);
    const g = await w.group(); const m = await w.member(g); await w.cycle(g, 1); ob = await w.obligation(g, 1, m, "pending"); tx = await mkTx();
  }, 60_000);
  afterEach(async () => { await db.close(); });
  const mkTx = async () => (await w.one<{ id: string }>(`INSERT INTO transactions (transaction_type, status, total_amount) VALUES ('contribution', 'pending', 1000) RETURNING id`)).id;
  const claimEvents = async () => (await w.types(ob)).filter(t => t === "payment_claimed").length;

  it("success: claim returns the row and exactly one payment_claimed event is written", async () => {
    expect((await db.query(CLAIM, [ob, tx])).rows).toHaveLength(1);
    expect(await claimEvents()).toBe(1);
  });

  it("genuine duplicate: second claim returns ZERO rows and NO error, and writes no event (the only case the route's 409 is correct for)", async () => {
    await db.query(CLAIM, [ob, tx]);
    const r = await db.query(CLAIM, [ob, await mkTx()]);
    expect(r.rows).toHaveLength(0);
    expect(await claimEvents()).toBe(1);
  });

  it("evidence capture failure: the claim SUCCEEDS with no error, the failure is recorded; EV001 is never raised on this table", async () => {
    await db.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (event_type <> 'payment_claimed') NOT VALID`);
    const r = await db.query(CLAIM, [ob, tx]);
    expect(r.rows).toHaveLength(1);                                                     // the route sees a normal claim
    expect(await claimEvents()).toBe(0);
    const f = await w.rows(`SELECT source_table, operation FROM evidence_capture_failures`);
    expect(f).toEqual([{ source_table: "group_cycle_contributions", operation: "UPDATE" }]);
    const run = (await w.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await w.rows(`SELECT kind FROM evidence_divergence_findings WHERE run_id = $1`, [run])).toEqual([{ kind: "known_capture_failure" }]);
  });

  it("failure-ledger recording failure: claim still succeeds, NOTHING is recorded (only a server WARNING); the divergence check is the only detector", async () => {
    await db.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (event_type <> 'payment_claimed') NOT VALID`);
    await db.exec(`ALTER TABLE public.evidence_capture_failures ADD CONSTRAINT zz_fail2 CHECK (source_table <> 'group_cycle_contributions') NOT VALID`);
    expect((await db.query(CLAIM, [ob, tx])).rows).toHaveLength(1);
    expect(await w.count(`SELECT count(*) AS c FROM evidence_capture_failures`)).toBe(0);
    const run = (await w.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await w.rows(`SELECT kind FROM evidence_divergence_findings WHERE run_id = $1`, [run])).toEqual([{ kind: "unexplained_divergence" }]);
  });

  it("cancellation / timeout inside capture: the whole claim statement ERRORS (57014 is re-raised) and the claim is rolled back -- the route would call this a duplicate", async () => {
    await db.exec(`CREATE FUNCTION zz_cancel() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'canceling statement due to statement timeout' USING ERRCODE = '57014'; END $$;
                   CREATE TRIGGER zz_cancel BEFORE INSERT ON public.group_obligation_events FOR EACH ROW EXECUTE FUNCTION zz_cancel()`);
    const e = await err(() => db.query(CLAIM, [ob, tx]));
    expect(e?.code).toBe("57014");
    expect((await w.one(`SELECT transaction_id FROM group_cycle_contributions WHERE id = $1`, [ob])).transaction_id).toBeNull();   // nothing claimed
    expect(await w.count(`SELECT count(*) AS c FROM evidence_capture_failures`)).toBe(0);                                          // and no failure row
  });

  it("retry after an evidence-induced error: once the cause is gone the same claim succeeds once, with one event", async () => {
    await db.exec(`CREATE FUNCTION zz_cancel() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'x' USING ERRCODE = '57014'; END $$;
                   CREATE TRIGGER zz_cancel BEFORE INSERT ON public.group_obligation_events FOR EACH ROW EXECUTE FUNCTION zz_cancel()`);
    expect((await err(() => db.query(CLAIM, [ob, tx])))?.code).toBe("57014");
    await db.exec(`DROP TRIGGER zz_cancel ON public.group_obligation_events`);
    expect((await db.query(CLAIM, [ob, await mkTx()])).rows).toHaveLength(1);
    expect(await claimEvents()).toBe(1);
  });

  it("ordinary (non-evidence) claim failure: errors with its own code, writes no evidence, leaves the row untouched", async () => {
    await db.exec(`CREATE FUNCTION zz_ordinary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'business rule' USING ERRCODE = 'P0001'; END $$;
                   CREATE TRIGGER zz_ordinary BEFORE UPDATE ON public.group_cycle_contributions FOR EACH ROW EXECUTE FUNCTION zz_ordinary()`);
    const e = await err(() => db.query(CLAIM, [ob, tx]));
    expect(e?.code).toBe("P0001");
    expect(await claimEvents()).toBe(0);
    expect((await w.one(`SELECT transaction_id FROM group_cycle_contributions WHERE id = $1`, [ob])).transaction_id).toBeNull();
  });

  it("GAP: an error in the capture function's derivation queries (outside its EXCEPTION block) is NOT capture-first -- it aborts the claim with a raw code, not EV001", async () => {
    await db.exec(`ALTER TABLE public.group_cycles RENAME TO group_cycles_zz`);          // the schedule lookup runs before the protected INSERT
    const e = await err(() => db.query(CLAIM, [ob, tx]));
    expect(e).not.toBeNull(); expect(e?.code).not.toBe("EV001");
    expect(await w.count(`SELECT count(*) AS c FROM evidence_capture_failures`)).toBe(0);
    await db.exec(`ALTER TABLE public.group_cycles_zz RENAME TO group_cycles`);
  });
});
