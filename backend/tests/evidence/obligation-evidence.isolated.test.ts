import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { bootEvidence, bootBase, upSql, downSql, world, legacyContributionWrite } from "./harness";

// Stage 1 / M1: the append-only evidence log for group obligations (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §5, §8, §10, §11).
// Real PostgreSQL engine (PGlite) running the tracked migration over a fixture mirrored from the live catalog.
// Single session: concurrency, replication and the hosted execution path are covered by the local-cluster and hosted runs (see the design doc).

describe("M1: transitions and classification", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await bootEvidence(["M1"]); w = world(db); }, 60_000);
  afterAll(async () => { await db.close(); });

  const fresh = async (status = "pending") => {
    const g = await w.group(); const m = await w.member(g); await w.cycle(g, 1);
    const ob = await w.obligation(g, 1, m, status);
    return { g, m, ob };
  };

  it("an INSERT records `opened`, copying the schedule clocks and the reported clocks", async () => {
    const { ob } = await fresh();
    const [e] = await w.events(ob);
    expect(e).toMatchObject({ event_type: "opened", provenance: "live", from_status: null, to_status: "pending" });
    expect(new Date(e.due_at).toISOString()).toBe("2026-02-01T09:00:00.000Z");
    expect(new Date(e.grace_ends_at).toISOString()).toBe("2026-02-04T09:00:00.000Z");
    expect(e.after).toMatchObject({ status: "pending", transaction_id: null });
    expect(e.detail.request_role).toBeDefined();
  });

  it("claim, release, paid: one event per row change, in order, with the authoritative payment time from the LEDGER", async () => {
    const { g, m, ob } = await fresh();
    const base = Date.now();   // ONE clock read: two separate reads straddled a millisecond tick under load and gave a 7001 ms skew (a test race, not a product defect)
    const at = new Date(base).toISOString(); const atPlus7 = new Date(base + 7000).toISOString();
    const tx = await w.pay(g, 1, m, at);
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [tx, ob]);
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = NULL WHERE id = $1`, [ob]);
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [tx, ob]);
    // the app's final write: re-sends the unchanged transaction_id, sets status and ITS OWN clock (7 seconds off the ledger)
    await db.query(`UPDATE group_cycle_contributions SET status = 'paid_on_time', paid_at = $3, transaction_id = $1, updated_at = now() WHERE id = $2`, [tx, ob, atPlus7]);
    expect(await w.types(ob)).toEqual(["opened", "payment_claimed", "claim_released", "payment_claimed", "paid"]);
    const paid = (await w.events(ob)).at(-1)!;
    expect(new Date(paid.payment_at_ledger).toISOString()).toBe(at);   // ledger, not the app's clock
    expect(new Date(paid.row_paid_at).toISOString()).toBe(atPlus7);          // reported, kept separately
    expect(paid.detail.skew_ms).toBe(7000);
    expect(paid.detail.validation).toEqual([]);
    expect(paid.changes).toHaveProperty("status");
    expect(paid.changes).not.toHaveProperty("transaction_id");                                     // unchanged value is not a change
    expect(new Date(paid.occurred_at).getTime()).toBeGreaterThan(new Date(paid.payment_at_ledger).getTime()); // recording time is not payment time
  });

  it("validation flags are recorded, never blocking: no transaction, wrong user, wrong cycle, no ledger", async () => {
    const a = await fresh();
    await legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = 'paid_on_time', paid_at = now() WHERE id = $1`, [a.ob]);
    expect((await w.events(a.ob)).at(-1)!.detail.validation).toEqual(["no_transaction"]);

    const b = await fresh();
    const tx = await w.pay(b.g, 2, b.m, "2026-02-01T10:00:00Z", { initiatedBy: await w.uuid() });   // wrong user and wrong cycle in metadata
    await legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = 'paid_on_time', paid_at = now(), transaction_id = $1 WHERE id = $2`, [tx, b.ob]);
    const v = (await w.events(b.ob)).at(-1)!.detail.validation as string[];
    expect(v).toEqual(expect.arrayContaining(["tx_wrong_user", "tx_mismatch"]));

    const c = await fresh();
    const tx2 = await w.pay(c.g, 1, c.m, "2026-02-01T10:00:00Z", { ledger: false, status: "pending" });
    await db.query(`UPDATE group_cycle_contributions SET status = 'paid_on_time', paid_at = now(), transaction_id = $1 WHERE id = $2`, [tx2, c.ob]);
    expect((await w.events(c.ob)).at(-1)!.detail.validation).toEqual(expect.arrayContaining(["tx_not_success", "ledger_missing"]));
    expect((await w.events(c.ob)).at(-1)!.payment_at_ledger).toBeNull();
  });

  it("missed, then recovered: the recovery is a separate event LINKED to the exact miss; the miss is never overwritten", async () => {
    const { g, m, ob } = await fresh();
    await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob]);
    const at = new Date().toISOString();
    const tx = await w.pay(g, 1, m, at);
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [tx, ob]);
    await db.query(`UPDATE group_cycle_contributions SET status = 'recovered', paid_at = now() WHERE id = $1`, [ob]);
    const ev = await w.events(ob);
    expect(ev.map(e => e.event_type)).toEqual(["opened", "missed", "payment_claimed", "recovered"]);
    expect(ev[1]).toMatchObject({ from_status: "pending", to_status: "missed" });
    expect(ev[1].detail.claim_in_flight).toBeUndefined();
    expect(Number(ev[3].recovers_seq)).toBe(Number(ev[1].seq));
    expect(new Date(ev[3].payment_at_ledger).toISOString()).toBe(at);
    expect(ev[1].after.status).toBe("missed");                                                    // the original miss stays as written
  });

  it("a miss written while a payment claim is in flight is flagged claim_in_flight (the detection-vs-claim race)", async () => {
    const { g, m, ob } = await fresh();
    const tx = await w.pay(g, 1, m, "2026-02-04T10:00:00Z", { status: "pending", ledger: false });
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [tx, ob]);
    await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1 AND status = 'pending'`, [ob]);
    const miss = (await w.events(ob)).find(e => e.event_type === "missed")!;
    expect(miss.detail.claim_in_flight).toBe(true);
    expect(miss.transaction_id).toBe(tx);
  });

  it("missed -> recovered -> (bug) missed -> recovered links each recovery to ITS OWN miss; one miss can be recovered once", async () => {
    const { ob } = await fresh();
    const upd = (s: string) => legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = $1 WHERE id = $2`, [s, ob]);
    await upd("missed"); await upd("recovered"); await upd("missed"); await upd("recovered");
    const ev = await w.events(ob);
    expect(ev.map(e => e.event_type)).toEqual(["opened", "missed", "recovered", "anomalous_transition", "recovered"]);
    expect(Number(ev[2].recovers_seq)).toBe(Number(ev[1].seq));
    expect(Number(ev[4].recovers_seq)).toBe(Number(ev[3].seq));        // the anomalous return to `missed` is itself a miss anchor
    // the database refuses a second recovery of the same miss, even if some other writer tried
    const err = await w.refused(() => db.query(
      `INSERT INTO group_obligation_events (obligation_id, group_id, cycle_number, member_id, user_id, event_type, to_status, changes, after, recovers_seq)
       SELECT obligation_id, group_id, cycle_number, member_id, user_id, 'recovered', 'recovered', '{}', '{}', $2 FROM group_obligation_events WHERE obligation_id = $1 LIMIT 1`, [ob, ev[1].seq]));
    expect(err).toMatch(/uq_goe_one_recovery_per_miss|duplicate key/);
  });

  it("a recovery with no miss on record links nothing and says so", async () => {
    const { ob } = await fresh("missed");   // inserted already `missed`: its `opened` event has to_status = missed (an anchor)
    await legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = 'recovered' WHERE id = $1`, [ob]);
    const rec = (await w.events(ob)).at(-1)!;
    expect(Number(rec.recovers_seq)).toBe(Number((await w.events(ob))[0].seq));
    const g2 = await w.group(); const m2 = await w.member(g2);
    const ob2 = await w.obligation(g2, 1, m2, "pending");
    await db.exec(`SET session_replication_role = replica`);       // an anomalous history: no miss was ever captured
    await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob2]);
    await db.exec(`SET session_replication_role = origin`);
    await legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = 'recovered' WHERE id = $1`, [ob2]);
    const r2 = (await w.events(ob2)).at(-1)!;
    expect(r2.event_type).toBe("recovered"); expect(r2.recovers_seq).toBeNull(); expect(r2.detail.no_unrecovered_miss).toBe(true);
  });

  it("anomalies are recorded, not blocked: paid -> pending, missed -> pending, claim value -> another value, paid_at-only change", async () => {
    const a = await fresh();
    await legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = 'paid_on_time', paid_at = now() WHERE id = $1`, [a.ob]);
    await db.query(`UPDATE group_cycle_contributions SET status = 'pending' WHERE id = $1`, [a.ob]);
    expect((await w.events(a.ob)).at(-1)).toMatchObject({ event_type: "anomalous_transition", from_status: "paid_on_time", to_status: "pending" });
    const b = await fresh();
    await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [b.ob]);
    await db.query(`UPDATE group_cycle_contributions SET status = 'pending' WHERE id = $1`, [b.ob]);
    expect((await w.events(b.ob)).at(-1).event_type).toBe("anomalous_transition");
    const c = await fresh();
    const t1 = await w.pay(c.g, 1, c.m, "2026-02-01T10:00:00Z"); const t2 = await w.pay(c.g, 1, c.m, "2026-02-01T10:01:00Z");
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [t1, c.ob]);
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [t2, c.ob]);
    expect((await w.events(c.ob)).at(-1).event_type).toBe("anomalous_transition");
    const d = await fresh();
    await legacyContributionWrite(db, `UPDATE group_cycle_contributions SET status = 'paid_early', paid_at = '2026-01-30T09:00:00Z' WHERE id = $1`, [d.ob]);
    await db.query(`UPDATE group_cycle_contributions SET paid_at = '2026-01-30T09:05:00Z' WHERE id = $1`, [d.ob]);
    expect((await w.events(d.ob)).at(-1).event_type).toBe("anomalous_transition");
  });

  it("no false events: identical values, updated_at only, and an upsert that re-sends unchanged columns", async () => {
    const { g, m, ob } = await fresh();
    const before = (await w.events(ob)).length;
    await db.query(`UPDATE group_cycle_contributions SET status = status, transaction_id = transaction_id, paid_at = paid_at, ef_coverage_claimed_at = ef_coverage_claimed_at WHERE id = $1`, [ob]);
    await db.query(`UPDATE group_cycle_contributions SET updated_at = now() + interval '1 minute' WHERE id = $1`, [ob]);
    await db.query(
      `INSERT INTO group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) VALUES ($1, 1, $2, $3, 'pending')
       ON CONFLICT (group_id, cycle_number, member_id) DO UPDATE SET status = EXCLUDED.status, user_id = EXCLUDED.user_id, group_id = EXCLUDED.group_id`, [g, m.id, m.userId]);
    expect((await w.events(ob)).length).toBe(before);
  });

  it("the openCycle upsert hazard is RECORDED: an upsert over a paid/missed row resets its status and leaves an anomalous_transition", async () => {
    const { g, m, ob } = await fresh();
    await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob]);
    await db.query(
      `INSERT INTO group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) VALUES ($1, 1, $2, $3, 'pending')
       ON CONFLICT (group_id, cycle_number, member_id) DO UPDATE SET status = EXCLUDED.status`, [g, m.id, m.userId]);
    const last = (await w.events(ob)).at(-1)!;
    expect(last).toMatchObject({ event_type: "anomalous_transition", from_status: "missed", to_status: "pending" });
  });

  it("one statement changing several tracked columns is ONE event whose `changes` lists them all (no artificial order)", async () => {
    const { g, m, ob } = await fresh();
    const tx = await w.pay(g, 1, m, "2026-02-01T10:00:00Z");
    await db.query(`UPDATE group_cycle_contributions SET status = 'paid_on_time', paid_at = '2026-02-01T10:00:02Z', transaction_id = $1 WHERE id = $2`, [tx, ob]);
    const ev = await w.events(ob);
    expect(ev.map(e => e.event_type)).toEqual(["opened", "paid"]);
    expect(Object.keys(ev[1].changes).sort()).toEqual(["paid_at", "status", "transaction_id"]);
    expect(ev[1].statement_at).toBeDefined();
  });

  it("a batch upsert: `opened` only for new rows, anomalies only for rows whose status really changed, all sharing one statement_at", async () => {
    const g = await w.group(); await w.cycle(g, 1);
    const ms = [await w.member(g), await w.member(g), await w.member(g)];
    const existing = await w.obligation(g, 1, ms[0], "pending");
    const paid = (await legacyContributionWrite(db, `INSERT INTO group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) VALUES ($1, 1, $2, $3, 'paid_on_time') RETURNING id`, [g, ms[1].id, ms[1].userId])).rows[0].id as string;   // a LEGACY paid row (no transaction), as the historical rows are
    const vals = ms.map((x, i) => `('${g}', 1, '${x.id}', '${x.userId}', 'pending')`).join(",");
    await db.query(`INSERT INTO group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) VALUES ${vals}
                    ON CONFLICT (group_id, cycle_number, member_id) DO UPDATE SET status = EXCLUDED.status`);
    expect(await w.types(existing)).toEqual(["opened"]);                         // pending -> pending: nothing
    expect(await w.types(paid)).toEqual(["opened", "anomalous_transition"]);     // paid -> pending: recorded
    const created = await w.rows(`SELECT event_type, statement_at FROM group_obligation_events WHERE group_id = $1 AND obligation_id NOT IN ($2, $3) AND event_type = 'opened'`, [g, existing, paid]);
    expect(created).toHaveLength(1);
    const ts = await w.rows(`SELECT DISTINCT statement_at FROM group_obligation_events WHERE group_id = $1 AND (event_type = 'anomalous_transition' OR obligation_id NOT IN ($2, $3))`, [g, existing, paid]);
    expect(ts).toHaveLength(1);
  });

  it("DELETE keeps a `deleted` event with the last known state, and Emergency Fund claim/release are recorded", async () => {
    const { ob } = await fresh("missed");
    await db.query(`UPDATE group_cycle_contributions SET ef_coverage_claimed_at = now() WHERE id = $1`, [ob]);
    await db.query(`UPDATE group_cycle_contributions SET ef_coverage_claimed_at = NULL WHERE id = $1`, [ob]);
    await db.query(`DELETE FROM group_cycle_contributions WHERE id = $1`, [ob]);
    expect(await w.types(ob)).toEqual(["opened", "ef_coverage_claimed", "ef_coverage_released", "deleted"]);
    const del = (await w.events(ob)).at(-1)!;
    expect(del).toMatchObject({ from_status: "missed", to_status: null });
    expect(del.after).toEqual({ deleted: true });
  });

  it("a rolled-back change leaves no event; a committed claim followed by a committed release leaves both", async () => {
    const { g, m, ob } = await fresh();
    const tx = await w.pay(g, 1, m, "2026-02-01T10:00:00Z", { ledger: false, status: "pending" });
    await db.exec(`BEGIN`);
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [tx, ob]);
    await db.exec(`ROLLBACK`);
    expect(await w.types(ob)).toEqual(["opened"]);
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [tx, ob]);
    await db.query(`UPDATE group_cycle_contributions SET transaction_id = NULL WHERE id = $1`, [ob]);
    expect(await w.types(ob)).toEqual(["opened", "payment_claimed", "claim_released"]);
  });
});
