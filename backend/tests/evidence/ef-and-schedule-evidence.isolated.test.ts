import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { bootEvidence, bootBase, upSql, downSql, world, type Mutator } from "./harness";

// Stage 1 / M1b (Emergency Fund relationships), M2a (cycle schedule and recipient history), M2b (membership payout fields):
// docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §6, §7, §10.2. Real PostgreSQL (PGlite) running the tracked migrations.

const err = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return e as { code?: string; message: string }; } };

describe("M1b: Emergency Fund coverage -> debt -> repayment evidence", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await bootEvidence(["M1", "M1b"]); w = world(db); }, 60_000);
  afterAll(async () => { await db.close(); });

  const missedObligation = async () => {
    const g = await w.group(); const m = await w.member(g); await w.cycle(g, 1);
    const ob = await w.obligation(g, 1, m, "missed");
    return { g, m, ob };
  };
  const openDebt = async (x: { g: string; m: { id: string; userId: string }; ob: string }, disb: string, amount = 5000) =>
    (await w.one<{ id: string }>(
      `INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount, reconciliation_note)
       VALUES ($1, 1, $2, $3, $4, $5, $6, '{"sumToppedUp": 5000}') RETURNING id`, [x.g, x.m.id, x.m.userId, x.ob, disb, amount])).id;

  it("the chain obligation -> coverage claim -> debt -> repayments is ONE ordered history keyed by the obligation, with references and no repayment amounts", async () => {
    const x = await missedObligation(); const disb = await w.uuid();
    await db.query(`UPDATE group_cycle_contributions SET ef_coverage_claimed_at = now() WHERE id = $1`, [x.ob]);
    const debt = await openDebt(x, disb);
    const t1 = await w.uuid(); const t2 = await w.uuid();
    await db.query(`INSERT INTO group_emergency_fund_debt_repayments (debt_id, amount, repayment_type, transaction_id) VALUES ($1, 2000, 'voluntary', $2)`, [debt, t1]);
    await db.query(`UPDATE group_emergency_fund_debts SET repaid_amount = 2000, status = 'partially_repaid' WHERE id = $1`, [debt]);
    await db.query(`INSERT INTO group_emergency_fund_debt_repayments (debt_id, amount, repayment_type, transaction_id) VALUES ($1, 3000, 'payout_deduction', $2)`, [debt, t2]);
    await db.query(`UPDATE group_emergency_fund_debts SET repaid_amount = 5000, status = 'repaid', repaid_at = now() WHERE id = $1`, [debt]);
    expect(await w.types(x.ob)).toEqual(["opened", "ef_coverage_claimed", "ef_debt_opened", "ef_repayment_recorded", "ef_debt_status_changed", "ef_repayment_recorded", "ef_debt_status_changed"]);
    const ev = await w.events(x.ob);
    const opened = ev[2];
    expect(opened).toMatchObject({ ef_debt_id: debt, ef_disbursement_transaction_id: disb, from_status: null, to_status: null });
    expect(Number(opened.ef_original_amount)).toBe(5000);
    expect(ev[3]).toMatchObject({ ef_repayment_transaction_id: t1, ef_debt_id: debt });
    expect(JSON.stringify(ev[3])).not.toMatch(/2000|"amount"/);                         // no money figure is copied for a repayment
    expect(ev[4].changes.status).toEqual({ old: "outstanding", new: "partially_repaid" });
    // exposure at the end, recomputed from references (original amount from the link event, repayments from the transactions' own rows)
    const exposure = await w.one<{ e: string }>(
      `SELECT (SELECT ef_original_amount FROM group_obligation_events WHERE ef_debt_id = $1 AND ef_original_amount IS NOT NULL ORDER BY seq DESC LIMIT 1)
              - COALESCE((SELECT sum(r.amount) FROM group_emergency_fund_debt_repayments r JOIN group_obligation_events e ON e.ef_repayment_transaction_id = r.transaction_id AND e.ef_debt_id = r.debt_id WHERE r.debt_id = $1), 0) AS e`, [debt]);
    expect(Number(exposure.e)).toBe(0);
  });

  it("a reconcile that rewrites the SAME link, amount and note produces NO event; a changed disbursement/note is recorded and the first value is preserved", async () => {
    const x = await missedObligation(); const d1 = await w.uuid(); const d2 = await w.uuid();
    const debt = await openDebt(x, d1);
    const upsert = (d: string, note: string) => db.query(
      `INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount, reconciliation_note)
       VALUES ($1, 1, $2, $3, $4, $5, 5000, $6::jsonb) ON CONFLICT (group_cycle_contribution_id) DO UPDATE SET
         disbursement_transaction_id = EXCLUDED.disbursement_transaction_id, original_amount = EXCLUDED.original_amount, reconciliation_note = EXCLUDED.reconciliation_note`,
      [x.g, x.m.id, x.m.userId, x.ob, d, note]);
    await upsert(d1, '{"sumToppedUp": 5000}');
    expect((await w.types(x.ob)).filter(t => t.startsWith("ef_"))).toEqual(["ef_debt_opened"]);
    await upsert(d2, '{"sumToppedUp": 4000, "varianceAmount": 1000}');
    const link = (await w.events(x.ob)).at(-1)!;
    expect(link.event_type).toBe("ef_debt_link_changed");
    expect(link.changes.disbursement_transaction_id).toEqual({ old: d1, new: d2 });
    expect(link.changes.reconciliation_note.old).toEqual({ sumToppedUp: 5000 });
    expect(link.ef_disbursement_transaction_id).toBe(d2);
    // repaid_amount alone (a cache) is not a tracked change
    const n = (await w.events(x.ob)).length;
    await db.query(`UPDATE group_emergency_fund_debts SET repaid_amount = 100 WHERE id = $1`, [debt]);
    expect((await w.events(x.ob)).length).toBe(n);
  });

  it("baseline over existing debts; the debt divergence check is clean, then reports an unexplained change", async () => {
    const base = await bootBase(); const wb = world(base);
    const g = await wb.group(); const m = await wb.member(g); await wb.cycle(g, 1); const ob = await wb.obligation(g, 1, m, "missed");
    await base.query(`INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount) VALUES ($1, 1, $2, $3, $4, $5, 5000)`, [g, m.id, m.userId, ob, await wb.uuid()]);
    await base.exec(upSql("M1")); await base.exec(upSql("M1b"));
    const ev = await wb.events(ob);
    expect(ev.map(e => e.event_type)).toEqual(["baseline", "baseline"]);
    expect(ev[1]).toMatchObject({ provenance: "baseline" }); expect(ev[1].ef_debt_id).not.toBeNull(); expect(Number(ev[1].ef_original_amount)).toBe(5000);
    const run1 = (await wb.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await wb.count(`SELECT count(*) AS c FROM evidence_divergence_findings WHERE run_id = $1`, [run1])).toBe(0);
    await base.exec(`SET session_replication_role = replica`);
    await base.query(`UPDATE group_emergency_fund_debts SET status = 'repaid', repaid_amount = 5000 WHERE group_cycle_contribution_id = $1`, [ob]);
    await base.exec(`SET session_replication_role = origin`);
    const run2 = (await wb.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await wb.rows(`SELECT source_table, kind FROM evidence_divergence_findings WHERE run_id = $1`, [run2])).toEqual([{ source_table: "group_emergency_fund_debts", kind: "unexplained_divergence" }]);
    await base.close();
  }, 60_000);

  it("FAIL-CLOSED with the dedicated code: a failing EF capture aborts the statement (EV001) and the surrounding atomic function rolls MONEY and debt back together", async () => {
    const db2 = await bootEvidence(["M1", "M1b"]); const w2 = world(db2);
    const g = await w2.group(); const m = await w2.member(g); await w2.cycle(g, 999); const ob = await w2.obligation(g, 999, m, "missed");
    const acct = (await w2.one<{ id: string }>(`INSERT INTO accounts (account_number, owner_type, account_type, balance) VALUES ('ZZ1', 'user', 'user_main', 10000) RETURNING id`)).id;
    const debt = (await w2.one<{ id: string }>(`INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount) VALUES ($1, 999, $2, $3, $4, $5, 5000) RETURNING id`, [g, m.id, m.userId, ob, await w2.uuid()])).id;
    await db2.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (cycle_number <> 999) NOT VALID`);   // inject a capture failure for cycle 999
    await db2.exec(`CREATE FUNCTION zz_repay(p_debt uuid, p_acct uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
      UPDATE accounts SET balance = balance - 2000 WHERE id = p_acct;
      INSERT INTO group_emergency_fund_debt_repayments (debt_id, amount, repayment_type, transaction_id) VALUES (p_debt, 2000, 'voluntary', gen_random_uuid());
    END $$`);
    const e = await err(() => db2.query(`SELECT zz_repay($1, $2)`, [debt, acct]));
    expect(e?.code).toBe("EV001");
    expect(e?.message).toMatch(/evidence_capture_failed/);
    expect(Number((await w2.one(`SELECT balance FROM accounts WHERE id = $1`, [acct])).balance)).toBe(10000);                     // the money movement was undone with it
    expect(await w2.count(`SELECT count(*) AS c FROM group_emergency_fund_debt_repayments`)).toBe(0);
    expect(await w2.count(`SELECT count(*) AS c FROM evidence_capture_failures`)).toBe(0);                                         // fail-closed writes no failure row
    await db2.close();
  }, 60_000);
});

describe("M2a: cycle schedule, recipient and promotion history", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await bootEvidence(["M1", "M2a"]); w = world(db); }, 60_000);
  afterAll(async () => { await db.close(); });
  const ev = (id: string) => w.rows(`SELECT * FROM group_schedule_events WHERE entity = 'cycle' AND entity_id = $1 ORDER BY seq`, [id]);
  const setup = async () => {
    const g = await w.group(); const a = await w.uuid(); const b = await w.uuid();
    await db.query(`INSERT INTO group_rotations (group_id, rotation_number, start_cycle, status, kind) VALUES ($1, 1, 1, 'active', 'initial')`, [g]);
    const c1 = (await w.one<{ id: string }>(`INSERT INTO group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) VALUES ($1, 1, '2026-03-01T09:00:00Z', '2026-03-04T09:00:00Z', $2, 1, 'collecting') RETURNING id`, [g, a])).id;
    const c2 = (await w.one<{ id: string }>(`INSERT INTO group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) VALUES ($1, 2, '2026-03-08T09:00:00Z', '2026-03-11T09:00:00Z', $2, 2, 'pending') RETURNING id`, [g, b])).id;
    return { g, a, b, c1, c2 };
  };

  it("scheduling records recipient, position, due and grace dates and the rotation in force", async () => {
    const s = await setup();
    const [e] = await ev(s.c1);
    expect(e).toMatchObject({ event_type: "scheduled", provenance: "live", rotation_number: 1, new_recipient_user_id: s.a, new_payout_position: 1, new_status: "collecting", old_recipient_user_id: null });
    expect(new Date(e.new_due_date).toISOString()).toBe("2026-03-01T09:00:00.000Z");
    expect(new Date(e.new_grace_ends_at).toISOString()).toBe("2026-03-04T09:00:00.000Z");
  });

  it("a promotion swap is two recorded changes, an undo is the reverse pair, and nothing is overwritten", async () => {
    const s = await setup();
    await db.query(`UPDATE group_cycles SET payout_recipient_user_id = $1, payout_position = 2, updated_at = now() WHERE id = $2`, [s.b, s.c1]);   // candidate takes the current slot
    await db.query(`UPDATE group_cycles SET payout_recipient_user_id = $1, payout_position = 1, updated_at = now() WHERE id = $2`, [s.a, s.c2]);   // defaulting recipient takes the later slot
    await db.query(`UPDATE group_cycles SET payout_recipient_user_id = $1, payout_position = 1, updated_at = now() WHERE id = $2`, [s.a, s.c1]);   // undo
    await db.query(`UPDATE group_cycles SET payout_recipient_user_id = $1, payout_position = 2, updated_at = now() WHERE id = $2`, [s.b, s.c2]);
    const e1 = await ev(s.c1); const e2 = await ev(s.c2);
    expect(e1.map(e => e.event_type)).toEqual(["scheduled", "recipient_changed", "recipient_changed"]);
    expect(e1[1]).toMatchObject({ old_recipient_user_id: s.a, new_recipient_user_id: s.b, old_payout_position: 1, new_payout_position: 2 });
    expect(e1[2]).toMatchObject({ old_recipient_user_id: s.b, new_recipient_user_id: s.a, old_payout_position: 2, new_payout_position: 1 });
    expect(e2[1]).toMatchObject({ old_recipient_user_id: s.b, new_recipient_user_id: s.a });
    expect(e1[0].new_recipient_user_id).toBe(s.a);                                       // the original assignment is still on record
  });

  it("completion resolves the payout transaction only where deterministic (idempotency key); otherwise it is deferred, never guessed", async () => {
    const s = await setup();
    await db.query(`INSERT INTO transactions (transaction_type, status, total_amount, idempotency_key) VALUES ('payout', 'success', 5000, $1)`, [`group-payout-${s.g}-cycle-1`]);
    const txId = (await w.one<{ id: string }>(`SELECT id FROM transactions WHERE idempotency_key = $1`, [`group-payout-${s.g}-cycle-1`])).id;
    await db.query(`UPDATE group_cycles SET status = 'completed' WHERE id = $1`, [s.c1]);
    await db.query(`UPDATE group_cycles SET status = 'completed' WHERE id = $1`, [s.c2]);
    const a = (await ev(s.c1)).at(-1)!; const b = (await ev(s.c2)).at(-1)!;
    expect(a).toMatchObject({ event_type: "cycle_status_changed", old_status: "collecting", new_status: "completed", payout_transaction_id: txId });
    expect(b.payout_transaction_id).toBeNull(); expect(b.detail.payout_tx).toBe("deferred");
  });

  it("date changes keep previous and new due and grace; deletion keeps the last state; unchanged writes produce nothing", async () => {
    const s = await setup();
    await db.query(`UPDATE group_cycles SET due_date = '2026-03-02T09:00:00Z', grace_ends_at = '2026-03-05T09:00:00Z' WHERE id = $1`, [s.c1]);
    const d = (await ev(s.c1)).at(-1)!;
    expect(d.event_type).toBe("cycle_dates_changed");
    expect(new Date(d.old_due_date).toISOString()).toBe("2026-03-01T09:00:00.000Z"); expect(new Date(d.new_due_date).toISOString()).toBe("2026-03-02T09:00:00.000Z");
    expect(new Date(d.old_grace_ends_at).toISOString()).toBe("2026-03-04T09:00:00.000Z"); expect(new Date(d.new_grace_ends_at).toISOString()).toBe("2026-03-05T09:00:00.000Z");
    const n = (await ev(s.c1)).length;
    await db.query(`UPDATE group_cycles SET status = status, payout_position = payout_position, due_date = due_date, updated_at = now() + interval '1 hour' WHERE id = $1`, [s.c1]);
    expect((await ev(s.c1)).length).toBe(n);
    await db.query(`DELETE FROM group_cycles WHERE id = $1`, [s.c1]);
    const del = (await ev(s.c1)).at(-1)!;
    expect(del).toMatchObject({ event_type: "cycle_deleted", old_payout_position: 1, new_payout_position: null });
    expect(del.after).toEqual({ deleted: true });
  });

  it("FAILURE POLICY by event type: a failing recipient change is FAIL-CLOSED (EV001, the swap aborts), a failing `completed` status is CAPTURE-FIRST (recorded, payout bookkeeping proceeds)", async () => {
    const db2 = await bootEvidence(["M1", "M2a"]); const w2 = world(db2);
    const g = await w2.group(); const a = await w2.uuid(); const b = await w2.uuid();
    const c = (await w2.one<{ id: string }>(`INSERT INTO group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) VALUES ($1, 5, now(), now(), $2, 1, 'collecting') RETURNING id`, [g, a])).id;
    await db2.exec(`ALTER TABLE public.group_schedule_events ADD CONSTRAINT zz_fail CHECK (cycle_number <> 5) NOT VALID`);
    const e = await err(() => db2.query(`UPDATE group_cycles SET payout_recipient_user_id = $1 WHERE id = $2`, [b, c]));
    expect(e?.code).toBe("EV001");
    expect((await w2.one(`SELECT payout_recipient_user_id AS r FROM group_cycles WHERE id = $1`, [c])).r).toBe(a);                 // unchanged
    await db2.query(`UPDATE group_cycles SET status = 'completed' WHERE id = $1`, [c]);                                                // does not throw
    expect((await w2.one(`SELECT status FROM group_cycles WHERE id = $1`, [c])).status).toBe("completed");
    const f = await w2.rows(`SELECT source_table, operation, attempted_event FROM evidence_capture_failures`);
    expect(f).toHaveLength(1); expect(f[0].attempted_event.event_type).toBe("cycle_status_changed");
    await db2.close();
  }, 60_000);

  it("baseline + divergence check for cycles: every pre-existing cycle gets one baseline; a change made in replica mode is reported", async () => {
    const base = await bootBase(); const wb = world(base);
    const g = await wb.group(); await wb.cycle(g, 1); await wb.cycle(g, 2);
    await base.exec(upSql("M1")); await base.exec(upSql("M2a"));
    const rows = await wb.rows(`SELECT * FROM group_schedule_events WHERE entity = 'cycle'`);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toMatchObject({ event_type: "baseline", provenance: "baseline", rotation_number: null, payout_transaction_id: null });
    await base.exec(upSql("M2a"));                                                                        // idempotent
    expect(await wb.count(`SELECT count(*) AS c FROM group_schedule_events WHERE entity = 'cycle'`)).toBe(2);
    await base.exec(`SET session_replication_role = replica`);
    await base.query(`UPDATE group_cycles SET payout_position = 9 WHERE group_id = $1 AND cycle_number = 1`, [g]);
    await base.exec(`SET session_replication_role = origin`);
    const run = (await wb.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await wb.rows(`SELECT source_table, kind FROM evidence_divergence_findings WHERE run_id = $1`, [run])).toEqual([{ source_table: "group_cycles", kind: "unexplained_divergence" }]);
    await base.close();
  }, 60_000);
});

describe("M2b: membership payout fields", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await bootEvidence(["M1", "M2a", "M2b", "M2bBaseline"]); w = world(db); }, 60_000);
  afterAll(async () => { await db.close(); });
  const mev = (id: string) => w.rows(`SELECT * FROM group_schedule_events WHERE entity = 'member' AND entity_id = $1 ORDER BY seq`, [id]);

  it("assignment, payout and reset are recorded; the cleared values and the rotation in force are preserved; counters and unchanged re-writes produce nothing", async () => {
    const g = await w.group(); const m = await w.member(g);
    await db.query(`INSERT INTO group_rotations (group_id, rotation_number, start_cycle, status, kind) VALUES ($1, 1, 1, 'active', 'initial')`, [g]);
    await db.query(`UPDATE group_members SET payout_position = 3, position_assigned_at = now() WHERE id = $1`, [m.id]);
    await db.query(`UPDATE group_members SET total_contributions_made = total_contributions_made + 1, updated_at = now() WHERE id = $1`, [m.id]);   // the per-payment counter write
    await db.query(`UPDATE group_members SET payout_position = payout_position, payout_collected = payout_collected WHERE id = $1`, [m.id]);        // unchanged re-write
    const at = new Date().toISOString();
    await db.query(`UPDATE group_members SET payout_collected = true, payout_collected_at = $2, payout_amount = 48500 WHERE id = $1`, [m.id, at]);
    // renewal: the new rotation row is inserted FIRST, then the member fields are reset
    await db.query(`INSERT INTO group_rotations (group_id, rotation_number, start_cycle, status, kind) VALUES ($1, 2, 6, 'forming', 'renewal')`, [g]);
    await db.query(`UPDATE group_members SET payout_collected = false, payout_collected_at = NULL, payout_amount = NULL, payout_position = NULL WHERE id = $1`, [m.id]);
    const e = await mev(m.id);
    expect(e.map(x => x.event_type)).toEqual(["position_assigned", "payout_recorded", "payout_flags_cleared"]);
    expect(e[0]).toMatchObject({ old_payout_position: null, new_payout_position: 3, rotation_number: 1 });
    expect(e[1]).toMatchObject({ old_payout_collected: false, new_payout_collected: true, rotation_number: 1 });
    expect(Number(e[1].new_payout_amount)).toBe(48500); expect(new Date(e[1].new_payout_collected_at).toISOString()).toBe(at);
    expect(e[1].detail.payout_tx).toBe("deferred");
    expect(e[2]).toMatchObject({ old_payout_collected: true, new_payout_collected: false, old_payout_position: 3, new_payout_position: null, rotation_number: 2 });
    expect(Number(e[2].old_payout_amount)).toBe(48500); expect(new Date(e[2].old_payout_collected_at).toISOString()).toBe(at);   // the cleared payout survives the reset
    expect(e[2].detail.cleared_belongs_to_rotation).toBe(1);
  });

  it("FAILURE POLICY: a failing payout flag write is CAPTURE-FIRST, a failing position assignment is FAIL-CLOSED (EV001)", async () => {
    const db2 = await bootEvidence(["M1", "M2a", "M2b"]); const w2 = world(db2);
    const g = await w2.group(); const m = await w2.member(g);
    await db2.exec(`ALTER TABLE public.group_schedule_events ADD CONSTRAINT zz_fail CHECK (group_id <> '${g}') NOT VALID`);
    await db2.query(`UPDATE group_members SET payout_collected = true, payout_amount = 100 WHERE id = $1`, [m.id]);
    expect((await w2.one(`SELECT payout_collected AS p FROM group_members WHERE id = $1`, [m.id])).p).toBe(true);
    expect(await w2.count(`SELECT count(*) AS c FROM evidence_capture_failures WHERE source_table = 'group_members'`)).toBe(1);
    const e = await err(() => db2.query(`UPDATE group_members SET payout_position = 7 WHERE id = $1`, [m.id]));
    expect(e?.code).toBe("EV001");
    expect((await w2.one(`SELECT payout_position AS p FROM group_members WHERE id = $1`, [m.id])).p).toBeNull();
    await db2.close();
  }, 60_000);

  it("the member baseline takes ROW locks only (no table lock), covers only members with something to record, and is idempotent", async () => {
    const sql = upSql("M2bBaseline").split("\n").filter(l => !l.trim().startsWith("--")).join("\n");
    expect(sql).not.toMatch(/LOCK TABLE/i); expect(sql).toMatch(/FOR UPDATE/); expect(sql).toMatch(/NOT EXISTS/);
    expect(upSql("M2b").split("\n").filter(l => !l.trim().startsWith("--")).join("\n")).not.toMatch(/FROM public\.group_members\s+gm|'installation_snapshot'/);   // phase 1 scans no data and writes no baseline
    const base = await bootBase(); const wb = world(base);
    const g = await wb.group(); const withPayout = await wb.member(g); const plain = await wb.member(g);
    await base.query(`UPDATE group_members SET payout_position = 1, payout_collected = true, payout_amount = 100 WHERE id = $1`, [withPayout.id]);
    for (const k of ["M1", "M2a", "M2b", "M2bBaseline"] as const) await base.exec(upSql(k));
    const rows = await wb.rows(`SELECT entity_id, event_type, provenance FROM group_schedule_events WHERE entity = 'member'`);
    expect(rows).toEqual([{ entity_id: withPayout.id, event_type: "baseline", provenance: "baseline" }]);
    await base.exec(upSql("M2bBaseline"));
    expect(await wb.count(`SELECT count(*) AS c FROM group_schedule_events WHERE entity = 'member'`)).toBe(1);
    const run = (await wb.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await wb.count(`SELECT count(*) AS c FROM evidence_divergence_findings WHERE run_id = $1`, [run])).toBe(0);      // defaults and baselined members are consistent
    await base.exec(`SET session_replication_role = replica`);
    await base.query(`UPDATE group_members SET payout_position = 5 WHERE id = $1`, [plain.id]);
    await base.exec(`SET session_replication_role = origin`);
    const run2 = (await wb.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await wb.rows(`SELECT source_table, kind FROM evidence_divergence_findings WHERE run_id = $1`, [run2])).toEqual([{ source_table: "group_members", kind: "unexplained_divergence" }]);
    await base.close();
  }, 60_000);

  it("all five migrations apply in order, every protection and privilege holds for the new tables, and every migration rolls back without losing evidence", async () => {
    const db2 = await bootEvidence(["M1", "M1b", "M2a", "M2b", "M2bBaseline"]); const w2 = world(db2);
    expect(await err(() => db2.exec(`TRUNCATE group_schedule_events`))).toMatchObject({ code: "EV002" });
    await db2.exec(`SET ROLE service_role`);
    expect((await err(() => db2.exec(`INSERT INTO group_schedule_events DEFAULT VALUES`)))?.message).toMatch(/permission denied/);
    await db2.exec(`RESET ROLE`);
    const modes = Object.fromEntries((await w2.rows(`SELECT tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal`)).map(r => [r.tgname, r.tgenabled]));
    for (const t of ["trg_gse_cycle_insert", "trg_gse_cycle_update", "trg_gse_cycle_delete", "trg_gse_member_payout", "trg_goe_ef_debt_insert", "trg_goe_ef_debt_update", "trg_goe_ef_repayment_insert"]) expect(modes[t], t).toBe("O");
    for (const t of ["trg_gse_immutable_row", "trg_gse_no_truncate"]) expect(modes[t], t).toBe("A");
    for (const k of ["M2bBaseline", "M2b", "M2a", "M1b", "M1"] as const) await db2.exec(downSql(k));
    expect(await w2.count(`SELECT count(*) AS c FROM pg_trigger WHERE tgname LIKE 'trg_gse_%' OR tgname LIKE 'trg_goe_%'`)).toBe(4);   // the protection triggers of the two retained log tables
    for (const k of ["M1", "M2a"] as const) await db2.exec(upSql(k));                                                                  // re-install works
    await db2.close();
  }, 60_000);
});

describe("M1b / M2: mutation checks", () => {
  const probeEf = async (db: PGlite) => {
    const w = world(db); const g = await w.group(); const m = await w.member(g); await w.cycle(g, 1); const ob = await w.obligation(g, 1, m, "missed");
    const d1 = await w.uuid(); const d2 = await w.uuid();
    await db.query(`INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount) VALUES ($1, 1, $2, $3, $4, $5, 5000)`, [g, m.id, m.userId, ob, d1]);
    await db.query(`UPDATE group_emergency_fund_debts SET disbursement_transaction_id = $1 WHERE group_cycle_contribution_id = $2`, [d2, ob]);
    return (await w.types(ob)).includes("ef_debt_link_changed");
  };
  const probeCycle = async (db: PGlite) => {
    const w = world(db); const g = await w.group(); const a = await w.uuid(); const b = await w.uuid();
    const c = (await w.one<{ id: string }>(`INSERT INTO group_cycles (group_id, cycle_number, due_date, grace_ends_at, payout_recipient_user_id, payout_position, status) VALUES ($1, 5, now(), now(), $2, 1, 'collecting') RETURNING id`, [g, a])).id;
    await db.exec(`ALTER TABLE public.group_schedule_events ADD CONSTRAINT zz_fail CHECK (cycle_number <> 5) NOT VALID`);
    await db.query(`UPDATE group_cycles SET status = 'completed' WHERE id = $1`, [c]);               // capture-first: must NOT throw
    return (await w.count(`SELECT count(*) AS c FROM evidence_capture_failures`)) === 1;
  };
  it("a debt link change classified as a status change is noticed", async () => {
    expect(await probeEf(await bootEvidence(["M1", "M1b"]))).toBe(true);
    const mutate: Mutator = (k, sql) => k === "M1b" ? sql.replace("v_type := 'ef_debt_link_changed';", "v_type := 'ef_debt_status_changed';") : sql;
    expect(await probeEf(await bootEvidence(["M1", "M1b"], mutate))).toBe(false);
  }, 60_000);
  it("making the `completed` status capture fail-closed is noticed (it would block the payout bookkeeping)", async () => {
    expect(await probeCycle(await bootEvidence(["M1", "M2a"]))).toBe(true);
    const mutate: Mutator = (k, sql) => k === "M2a" ? sql.replace("v_fail_closed := (v_type <> 'cycle_status_changed');", "v_fail_closed := true;") : sql;
    let ok: boolean; try { ok = await probeCycle(await bootEvidence(["M1", "M2a"], mutate)); } catch { ok = false; }
    expect(ok).toBe(false);
  }, 60_000);
});
