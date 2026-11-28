import { describe, it, expect, afterAll, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { bootEvidence, bootBase, upSql, downSql, world, type Mutator, legacyContributionWrite } from "./harness";

// Stage 1 / M1: protection, trigger modes, privileges, failure handling, baseline, rollback and mutation checks
// (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §5.3, §8.7, §10.1-10.3, §11.2: R, F, I7 and the security requirements).

const TABLES = ["group_obligation_events", "evidence_capture_failures", "evidence_divergence_findings"];
const UPD: Record<string, string> = { group_obligation_events: "detail = detail", evidence_capture_failures: "error_message = error_message", evidence_divergence_findings: "kind = kind" };
const asRole = async (db: PGlite, role: string, fn: () => Promise<void>) => { await db.exec(`SET ROLE ${role}`); try { await fn(); } finally { await db.exec(`RESET ROLE`); } };
const err = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return (e as Error).message; } };

describe("M1: protection, trigger modes and privileges", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await bootEvidence(["M1"]); w = world(db); }, 60_000);
  afterAll(async () => { await db.close(); });

  const obligation = async (status = "pending") => { const g = await w.group(); const m = await w.member(g); await w.cycle(g, 1); return { g, m, ob: await w.obligation(g, 1, m, status) }; };

  it("UPDATE, DELETE and TRUNCATE of every evidence table are refused for the OWNER, with the dedicated code, also in replica mode (protection triggers are ALWAYS)", async () => {
    await obligation();
    for (const t of TABLES) {
      for (const stmt of [`UPDATE ${t} SET id = id`, `DELETE FROM ${t}`, `TRUNCATE ${t}`]) {
        if (t === "group_obligation_events") expect(await err(() => db.exec(stmt.replace("SET id = id", "SET detail = detail")))).toMatch(/evidence_immutable/);
        else if (stmt.startsWith("UPDATE")) { /* these tables are empty here; a statement that touches no row cannot fire a row trigger */ }
        else if (stmt.startsWith("DELETE")) { /* same */ }
        else expect(await err(() => db.exec(stmt))).toMatch(/evidence_immutable/);
      }
    }
    await db.exec(`SET session_replication_role = replica`);
    try {
      expect(await err(() => db.exec(`UPDATE group_obligation_events SET detail = detail`))).toMatch(/evidence_immutable/);
      expect(await err(() => db.exec(`DELETE FROM group_obligation_events`))).toMatch(/evidence_immutable/);
      expect(await err(() => db.exec(`TRUNCATE group_obligation_events`))).toMatch(/evidence_immutable/);
      expect(await err(() => db.exec(`TRUNCATE evidence_capture_failures`))).toMatch(/evidence_immutable/);
    } finally { await db.exec(`SET session_replication_role = origin`); }
  });

  it("the refusal carries the dedicated SQLSTATE EV002", async () => {
    const code = await w.refusedCode(() => db.exec(`DELETE FROM group_obligation_events`));
    expect(code).toBe("EV002");
  });

  it("trigger MODES: capture triggers are ORIGIN ('O'), protection triggers are ALWAYS ('A')", async () => {
    const modes = Object.fromEntries((await w.rows(`SELECT tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal`)).map(r => [r.tgname, r.tgenabled]));
    for (const t of ["trg_goe_insert", "trg_goe_update", "trg_goe_delete"]) expect(modes[t]).toBe("O");
    for (const t of ["trg_goe_immutable_row", "trg_goe_no_truncate", "trg_ecf_immutable_row", "trg_ecf_no_truncate", "trg_edf_immutable_row", "trg_edf_no_truncate"]) expect(modes[t]).toBe("A");
  });

  it("REPLICA MODE: a source change is NOT captured (no manufactured live history) and the divergence check reports it as unexplained", async () => {
    const { ob } = await obligation();
    await db.exec(`SET session_replication_role = replica`);
    await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob]);
    await db.exec(`SET session_replication_role = origin`);
    expect(await w.types(ob)).toEqual(["opened"]);
    const run = (await w.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    const f = await w.rows(`SELECT kind, source_pk FROM evidence_divergence_findings WHERE run_id = $1 AND source_pk = $2`, [run, ob]);
    expect(f).toEqual([{ kind: "unexplained_divergence", source_pk: ob }]);
  });

  it("PRIVILEGES: anon, authenticated and service_role cannot INSERT, UPDATE, DELETE or TRUNCATE any evidence table; only service_role may SELECT", async () => {
    await obligation();
    for (const role of ["anon", "authenticated", "service_role"]) {
      await asRole(db, role, async () => {
        for (const t of TABLES) {
          for (const stmt of [`INSERT INTO ${t} DEFAULT VALUES`, `UPDATE ${t} SET ${UPD[t]}`, `DELETE FROM ${t}`, `TRUNCATE ${t}`]) {
            expect(await err(() => db.exec(stmt)), `${role}: ${stmt}`).toMatch(/permission denied/);
          }
          const sel = await err(() => db.exec(`SELECT 1 FROM ${t} LIMIT 1`));
          if (role === "service_role") expect(sel).toBeNull(); else expect(sel, `${role} select ${t}`).toMatch(/permission denied/);
        }
      });
    }
  });

  it("the API role's own writes still produce evidence (SECURITY DEFINER), though it cannot call the capture function or write the log", async () => {
    const { ob } = await obligation();
    await asRole(db, "service_role", async () => {
      await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob]);
      expect(await err(() => db.exec(`SELECT public.goe_capture()`))).toMatch(/permission denied/);
      expect(await err(() => db.exec(`SELECT public.evidence_record_failure('t','p','o','s','m','{}',false)`))).toMatch(/permission denied/);
      expect(await err(() => db.exec(`SELECT public.run_evidence_divergence_check()`))).toBeNull();     // service_role may run the check
    });
    expect(await w.types(ob)).toEqual(["opened", "missed"]);
    expect((await w.events(ob))[1].detail.request_role).toBe("service_role");
    await asRole(db, "anon", async () => { expect(await err(() => db.exec(`SELECT public.run_evidence_divergence_check()`))).toMatch(/permission denied/); });
  });

  it("function hardening: SECURITY DEFINER with a pinned search_path that ends in pg_temp; no EXECUTE for PUBLIC, anon or authenticated on any evidence function", async () => {
    const fns = await w.rows(`SELECT proname, prosecdef, proconfig, pg_get_userbyid(proowner) AS owner, proacl::text AS acl FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                              AND proname IN ('goe_capture','evidence_record_failure','evidence_check_obligations','run_evidence_divergence_check','evidence_note_obligation_divergence','goe_tracked','goe_classify','evidence_ts','evidence_block_mutation')`);
    expect(fns).toHaveLength(9);
    for (const f of fns) {
      expect(String(f.proconfig), f.proname).toMatch(/search_path=pg_catalog, public, pg_temp/);
      expect(f.acl ?? "", f.proname).not.toMatch(/(^|[{,])=X/);          // an empty grantee is PUBLIC
      expect(f.acl ?? "", f.proname).not.toMatch(/anon=|authenticated=/);
    }
    for (const n of ["goe_capture", "evidence_record_failure", "evidence_check_obligations", "run_evidence_divergence_check", "evidence_note_obligation_divergence"]) {
      expect(fns.find(f => f.proname === n)!.prosecdef, n).toBe(true);
    }
    expect(new Set(fns.map(f => f.owner)).size).toBe(1);
  });

  it("a temp table named like the log cannot hijack the privileged insert (functions are schema-qualified, pg_temp is last)", async () => {
    const { ob } = await obligation();
    await asRole(db, "service_role", async () => {
      await db.exec(`CREATE TEMP TABLE group_obligation_events (seq int, junk text)`);
      await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob]);
      expect((await db.query(`SELECT count(*)::int AS c FROM pg_temp.group_obligation_events`)).rows[0]).toEqual({ c: 0 });
      await db.exec(`DROP TABLE pg_temp.group_obligation_events`);
    });
    expect(await w.types(ob)).toEqual(["opened", "missed"]);
  });

  it("schema constraints: a recovery cannot link to another obligation's miss; links only on recovered; baseline/provenance and EF pairing are enforced", async () => {
    const a = await obligation("missed"); const b = await obligation();
    const aMiss = (await w.events(a.ob))[0];
    const ins = (cols: string, vals: string) => db.exec(`INSERT INTO group_obligation_events (obligation_id, group_id, cycle_number, member_id, user_id, changes, after, ${cols}) SELECT id, group_id, cycle_number, member_id, user_id, '{}', '{}', ${vals} FROM group_cycle_contributions WHERE id = '${b.ob}'`);
    expect(await err(() => ins("event_type, to_status, recovers_seq", `'recovered', 'recovered', ${aMiss.seq}`))).toMatch(/violates foreign key|foreign key constraint/);
    expect(await err(() => ins("event_type, recovers_seq", `'paid', ${aMiss.seq}`))).toMatch(/check constraint/);
    expect(await err(() => ins("event_type, provenance", `'baseline', 'live'`))).toMatch(/check constraint/);
    expect(await err(() => ins("event_type, provenance", `'paid', 'baseline'`))).toMatch(/check constraint/);
    expect(await err(() => ins("event_type", `'ef_debt_opened'`))).toMatch(/check constraint/);
    expect(await err(() => ins("event_type, ef_repayment_transaction_id", `'paid', gen_random_uuid()`))).toMatch(/check constraint/);
    expect(await err(() => ins("event_type", `'not_a_type'`))).toMatch(/check constraint/);
  });
});

describe("M1: failure handling (capture-first policy)", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await bootEvidence(["M1"]); w = world(db); await db.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (cycle_number <> 999)`); }, 60_000);
  afterAll(async () => { await db.close(); });

  it("F1: capture fails, the failure-ledger insert succeeds: the BUSINESS change commits and the failure row carries the full attempted event", async () => {
    const g = await w.group(); const m = await w.member(g);
    const ob = await w.obligation(g, 999, m);
    expect((await w.one(`SELECT status FROM group_cycle_contributions WHERE id = $1`, [ob])).status).toBe("pending");
    expect(await w.types(ob)).toEqual([]);
    const f = await w.rows(`SELECT * FROM evidence_capture_failures WHERE source_pk = $1`, [ob]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ source_table: "group_cycle_contributions", operation: "INSERT", sqlstate: "23514" });
    expect(f[0].attempted_event).toMatchObject({ obligation_id: ob, event_type: "opened", to_status: "pending" });
  });

  it("F3: if the outer business transaction rolls back, there is no change, no event AND no failure row", async () => {
    const g = await w.group(); const m = await w.member(g);
    const before = await w.count(`SELECT count(*) AS c FROM evidence_capture_failures`);
    await db.exec(`BEGIN`);
    await w.obligation(g, 999, m);
    await db.exec(`ROLLBACK`);
    expect(await w.count(`SELECT count(*) AS c FROM evidence_capture_failures`)).toBe(before);
    expect(await w.count(`SELECT count(*) AS c FROM group_cycle_contributions WHERE cycle_number = 999 AND member_id = $1`, [m.id])).toBe(0);
  });

  it("F5: in a multi-row statement only the failing row is lost (and recorded); the others have events", async () => {
    const g = await w.group(); const m1 = await w.member(g); const m2 = await w.member(g);
    await db.query(`INSERT INTO group_cycle_contributions (group_id, cycle_number, member_id, user_id) VALUES ($1, 1, $2, $3), ($1, 999, $4, $5)`, [g, m1.id, m1.userId, m2.id, m2.userId]);
    const rows = await w.rows(`SELECT id, cycle_number FROM group_cycle_contributions WHERE group_id = $1 ORDER BY cycle_number`, [g]);
    expect(await w.types(rows[0].id)).toEqual(["opened"]);
    expect(await w.types(rows[1].id)).toEqual([]);
    expect(await w.count(`SELECT count(*) AS c FROM evidence_capture_failures WHERE source_pk = $1`, [rows[1].id])).toBe(1);
  });

  it("F7: the divergence check reports a row whose capture failed WITH a failure row as known_capture_failure, and healthy rows not at all", async () => {
    const run = (await w.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    const kinds = await w.rows(`SELECT kind, count(*)::int AS n FROM evidence_divergence_findings WHERE run_id = $1 GROUP BY kind`, [run]);
    expect(kinds).toEqual([{ kind: "known_capture_failure", n: 2 }]);      // the F1 row and the F5 row; nothing else (F3 rolled back)
  });

  it("F8: an unexplained divergence is repaired only by a `divergence_noted` event (provenance reconciled, transition time unknown), after which the check is clean and recovery can link to it", async () => {
    const db2 = await bootEvidence(["M1"]); const w2 = world(db2);
    const g = await w2.group(); const m = await w2.member(g); await w2.cycle(g, 1); const ob = await w2.obligation(g, 1, m);
    await db2.exec(`SET session_replication_role = replica`);
    await db2.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob]);
    await db2.exec(`SET session_replication_role = origin`);
    const seq = (await w2.one<{ s: number }>(`SELECT public.evidence_note_obligation_divergence($1, 'replica-mode repair test') AS s`, [ob])).s;
    const ev = (await w2.events(ob)).at(-1)!;
    expect(ev).toMatchObject({ event_type: "divergence_noted", provenance: "reconciled", from_status: "pending", to_status: "missed" });
    expect(ev.detail).toMatchObject({ transition_time: "unknown", note: "replica-mode repair test" });
    expect(Number(ev.seq)).toBe(Number(seq));
    const run = (await w2.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await w2.count(`SELECT count(*) AS c FROM evidence_divergence_findings WHERE run_id = $1`, [run])).toBe(0);
    await legacyContributionWrite(db2, `UPDATE group_cycle_contributions SET status = 'recovered' WHERE id = $1`, [ob]);
    expect(Number((await w2.events(ob)).at(-1)!.recovers_seq)).toBe(Number(seq));
    await db2.close();
  });

  it("F10: evidence with no source row and no `deleted` event (a deletion made with capture off) is reported as event_without_source", async () => {
    const db2 = await bootEvidence(["M1"]); const w2 = world(db2);
    const g = await w2.group(); const m = await w2.member(g); await w2.cycle(g, 1); const ob = await w2.obligation(g, 1, m);
    await db2.exec(`SET session_replication_role = replica`);
    await db2.query(`DELETE FROM group_cycle_contributions WHERE id = $1`, [ob]);
    await db2.exec(`SET session_replication_role = origin`);
    const run = (await w2.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await w2.rows(`SELECT kind FROM evidence_divergence_findings WHERE run_id = $1 AND source_pk = $2`, [run, ob])).toEqual([{ kind: "event_without_source" }]);
    await db2.close();
  });

  it("F2: when BOTH the capture and the failure-ledger insert fail, the business change still commits, nothing is recorded, and only the divergence check can find it", async () => {
    const db2 = await bootEvidence(["M1"]); const w2 = world(db2);
    await db2.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (cycle_number <> 999);
                    ALTER TABLE public.evidence_capture_failures ADD CONSTRAINT zz_fail2 CHECK (false)`);
    const g = await w2.group(); const m = await w2.member(g);
    const ob = await w2.obligation(g, 999, m);
    expect(await w2.count(`SELECT count(*) AS c FROM group_cycle_contributions WHERE id = $1`, [ob])).toBe(1);
    expect(await w2.types(ob)).toEqual([]);
    expect(await w2.count(`SELECT count(*) AS c FROM evidence_capture_failures`)).toBe(0);
    const run = (await w2.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await w2.rows(`SELECT kind FROM evidence_divergence_findings WHERE run_id = $1`, [run])).toEqual([{ kind: "unexplained_divergence" }]);
    await db2.close();
  });
});

describe("M1: baseline, rollback and installation properties", () => {
  it("the baseline is ONE statement over the locked table, group_cycles and ledger_entries and never reads `transactions` (I7)", () => {
    const sql = upSql("M1").split("\n").filter(l => !l.trim().startsWith("--")).join("\n");
    const start = sql.indexOf("INSERT INTO public.group_obligation_events\n  (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance");
    expect(start).toBeGreaterThan(0);
    const baseline = sql.slice(start);
    expect(baseline.match(/INSERT INTO/g)).toHaveLength(1);
    expect(baseline).not.toMatch(/public\.transactions|\btransactions\b/);
    expect(baseline).toMatch(/group_cycle_contributions/); expect(baseline).toMatch(/group_cycles/); expect(baseline).toMatch(/ledger_entries/);
    expect(sql.trimStart().startsWith("BEGIN;")).toBe(true); expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(sql).toMatch(/SET LOCAL lock_timeout/); expect(sql).toMatch(/LOCK TABLE public\.group_cycle_contributions IN SHARE ROW EXCLUSIVE MODE/);
  });

  it("baseline over existing rows: one `baseline` per row, provenance and installation identity, ledger time resolved, transaction validation NOT evaluated, history chains from it", async () => {
    const db = await bootBase(); const w = world(db);
    const g = await w.group(); await w.cycle(g, 1);
    const ms = [await w.member(g), await w.member(g), await w.member(g), await w.member(g)];
    const at = new Date().toISOString();
    const tx = await w.pay(g, 1, ms[0], at);
    const rows = [await w.obligation(g, 1, ms[0], "pending"), await w.obligation(g, 1, ms[1], "missed"), await w.obligation(g, 1, ms[2], "recovered"), await w.obligation(g, 1, ms[3], "pending")];
    await db.query(`UPDATE group_cycle_contributions SET status = 'paid_on_time', transaction_id = $1, paid_at = $2 WHERE id = $3`, [tx, at, rows[0]]);
    await db.exec(upSql("M1"));
    const b = await w.rows(`SELECT * FROM group_obligation_events ORDER BY obligation_id`);
    expect(b).toHaveLength(4);
    expect(new Set(b.map(e => e.detail.installation_id)).size).toBe(1);
    for (const e of b) {
      expect(e).toMatchObject({ event_type: "baseline", provenance: "baseline", from_status: null, recovers_seq: null });
      expect(e.detail).toMatchObject({ source: "installation_snapshot", transition_time: "unknown", validation: "not_evaluated" });
    }
    const paid = b.find(e => e.obligation_id === rows[0])!;
    expect(new Date(paid.payment_at_ledger).toISOString()).toBe(at);                // current authoritative fact, found by lookup
    expect(paid.tx_created_at).toBeNull();                                           // transactions are not read
    // later history chains: recovering a baseline-missed row links to its baseline
    await db.query(`UPDATE group_cycle_contributions SET status = 'recovered' WHERE id = $1`, [rows[1]]);
    const ev = await w.events(rows[1]);
    expect(ev.map(e => e.event_type)).toEqual(["baseline", "recovered"]);
    expect(Number(ev[1].recovers_seq)).toBe(Number(ev[0].seq));
    // re-applying the migration is idempotent: no new baselines, objects intact
    await db.exec(upSql("M1"));
    expect(await w.count(`SELECT count(*) AS c FROM group_obligation_events`)).toBe(5);
    await db.close();
  }, 60_000);

  it("rollback removes ONLY the capture machinery; the tables, rows and protection stay; a change during the gap is detected, and re-installation baselines only rows with no events", async () => {
    const db = await bootEvidence(["M1"]); const w = world(db);
    const g = await w.group(); await w.cycle(g, 1); const m = await w.member(g); const m2 = await w.member(g);
    const ob = await w.obligation(g, 1, m);
    await db.exec(downSql("M1"));
    const left = await w.rows(`SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND (proname LIKE 'goe\\_%' OR proname LIKE 'evidence\\_check%' OR proname = 'run_evidence_divergence_check')`);
    expect(left).toEqual([]);
    expect(await w.count(`SELECT count(*) AS c FROM pg_trigger WHERE tgname LIKE 'trg_goe_%' AND NOT tgisinternal`)).toBe(2);   // only the two protection triggers remain
    expect(await w.count(`SELECT count(*) AS c FROM group_obligation_events`)).toBe(1);                                         // the evidence is kept
    expect(await err(() => db.exec(`TRUNCATE group_obligation_events`))).toMatch(/evidence_immutable/);                          // and still protected
    await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob]);                                // uncaptured change in the gap
    const ob2 = await w.obligation(g, 2, m2);                                                                                     // new row in the gap
    await db.exec(upSql("M1"));                                                                                                   // re-install
    expect(await w.types(ob)).toEqual(["opened"]);                                                                                // already has an event, so NOT re-baselined
    expect(await w.types(ob2)).toEqual(["baseline"]);
    const run = (await w.one<{ r: string }>(`SELECT public.run_evidence_divergence_check() AS r`)).r;
    expect(await w.rows(`SELECT kind, source_pk FROM evidence_divergence_findings WHERE run_id = $1`, [run])).toEqual([{ kind: "unexplained_divergence", source_pk: ob }]);
    await db.close();
  }, 60_000);
});

// ── mutation checks: deliberately break one safeguard at a time and confirm the probes notice ─────────────────────────────────
async function probe(db: PGlite) {
  const w = world(db); const out: Record<string, boolean> = {};
  const g = await w.group(); await w.cycle(g, 1);
  const m = await w.member(g); const ob = await w.obligation(g, 1, m);
  const tx = await w.pay(g, 1, m, new Date().toISOString(), { ledger: false, status: "pending" });
  // claim null -> value must be an event
  await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [tx, ob]);
  out.claimRecorded = (await w.types(ob)).includes("payment_claimed");
  // the recovery of a missed-and-claimed row must link to the MISS, not to a later claim on the missed row
  await db.query(`UPDATE group_cycle_contributions SET status = 'missed' WHERE id = $1`, [ob]);
  await db.query(`UPDATE group_cycle_contributions SET transaction_id = NULL WHERE id = $1`, [ob]);
  await db.query(`UPDATE group_cycle_contributions SET transaction_id = $1 WHERE id = $2`, [tx, ob]);
  await db.query(`UPDATE group_cycle_contributions SET status = 'recovered' WHERE id = $1`, [ob]);
  const ev = await w.events(ob); const miss = ev.find(e => e.event_type === "missed"); const rec = ev.find(e => e.event_type === "recovered");
  out.recoveryLinksMiss = !!miss && !!rec && Number(rec.recovers_seq) === Number(miss.seq);
  // no duplicate recovery of one miss
  out.duplicateRecoveryRefused = !!miss && (await err(() => db.query(
    `INSERT INTO group_obligation_events (obligation_id, group_id, cycle_number, member_id, user_id, event_type, to_status, changes, after, recovers_seq)
     VALUES ($1, $2, 1, $3, $4, 'recovered', 'recovered', '{}', '{}', $5)`, [ob, g, m.id, m.userId, miss.seq]))) !== null;
  // unchanged-value update: no event and no failure row
  const n0 = (await w.events(ob)).length;
  await db.query(`UPDATE group_cycle_contributions SET status = status, transaction_id = transaction_id WHERE id = $1`, [ob]);
  out.noFalseEvent = (await w.events(ob)).length === n0;
  // replica mode: capture silent, protection holds
  await db.exec(`SET session_replication_role = replica`);
  await db.query(`UPDATE group_cycle_contributions SET ef_coverage_claimed_at = now() WHERE id = $1`, [ob]);
  out.protectionHoldsInReplica = (await err(() => db.exec(`DELETE FROM group_obligation_events`))) !== null;
  await db.exec(`SET session_replication_role = origin`);
  out.captureSilentInReplica = (await w.events(ob)).length === n0;
  out.truncateRefused = (await err(() => db.exec(`TRUNCATE group_obligation_events`))) !== null;
  // the API role cannot write the log
  await db.exec(`SET ROLE service_role`);
  out.apiRoleCannotWrite = /permission denied/.test((await err(() => db.exec(`INSERT INTO group_obligation_events DEFAULT VALUES`))) ?? "") && /permission denied/.test((await err(() => db.exec(`UPDATE group_obligation_events SET detail = detail`))) ?? "");
  await db.exec(`RESET ROLE`);
  // capture-first: a failing capture records the failure and does NOT block the business statement
  await db.exec(`ALTER TABLE public.group_obligation_events ADD CONSTRAINT zz_fail CHECK (cycle_number <> 999)`);
  const m3 = await w.member(g);
  let blocked = false;
  try { await w.obligation(g, 999, m3); } catch { blocked = true; }
  out.captureFirst = !blocked && (await w.count(`SELECT count(*) AS c FROM evidence_capture_failures`)) === 1;
  return out;
}

describe("M1: mutation checks (each deliberate defect must be noticed by the probes)", () => {
  const cases: { name: string; mutate: (sql: string) => string; breaks: string }[] = [
    { name: "claim detection made NULL-unsafe", breaks: "claimRecorded",
      mutate: s => s.replace("IF o.transaction_id IS DISTINCT FROM n.transaction_id THEN\n    IF o.transaction_id IS NULL", "IF o.transaction_id <> n.transaction_id THEN\n    IF o.transaction_id IS NULL") },
    { name: "miss anchor includes claims on a missed row", breaks: "recoveryLinksMiss",
      mutate: s => s.replace(" AND e.from_status IS DISTINCT FROM 'missed'   -- a miss anchor", "   -- a miss anchor") },
    { name: "unique index on recovers_seq removed", breaks: "duplicateRecoveryRefused",
      mutate: s => s.replace(/CREATE UNIQUE INDEX IF NOT EXISTS uq_goe_one_recovery_per_miss[^\n]*\n/, "") },
    { name: "function-side empty-change guard AND the WHEN gate removed", breaks: "noFalseEvent",
      mutate: s => s.replace("    IF v_type IS NULL THEN RETURN NULL; END IF;   -- nothing tracked changed: no event\n", "    IF v_type IS NULL THEN v_type := 'anomalous_transition'; END IF;\n").replace("  IF TG_OP = 'UPDATE' AND v_changes = '{}'::jsonb THEN RETURN NULL; END IF;\n", "").replace(/FOR EACH ROW WHEN \([\s\S]*?\)\n  EXECUTE FUNCTION public\.goe_capture\(\);/, "FOR EACH ROW EXECUTE FUNCTION public.goe_capture();") },
    { name: "protection triggers left in ORIGIN mode (ALWAYS removed)", breaks: "protectionHoldsInReplica",
      mutate: s => s.replace(/ALTER TABLE public\.group_obligation_events ENABLE ALWAYS TRIGGER trg_goe_immutable_row;\n/, "") },
    { name: "capture trigger made ALWAYS", breaks: "captureSilentInReplica",
      mutate: s => s.replace("COMMIT;", "ALTER TABLE public.group_cycle_contributions ENABLE ALWAYS TRIGGER trg_goe_update;\nCOMMIT;") },
    { name: "TRUNCATE guard removed", breaks: "truncateRefused",
      mutate: s => s.replace(/DROP TRIGGER IF EXISTS trg_goe_no_truncate[\s\S]*?FOR EACH STATEMENT EXECUTE FUNCTION public\.evidence_block_mutation\(\);\n/, "").replace("ALTER TABLE public.group_obligation_events ENABLE ALWAYS TRIGGER trg_goe_no_truncate;\n", "") },
    { name: "table privileges not revoked from the API roles", breaks: "apiRoleCannotWrite",
      mutate: s => s.replace("REVOKE ALL ON TABLE public.group_obligation_events      FROM PUBLIC, anon, authenticated, service_role;\n", "") },
    { name: "capture-first handler removed (a failed capture blocks the business statement)", breaks: "captureFirst",
      mutate: s => s.replace("      PERFORM public.evidence_record_failure('group_cycle_contributions', r.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, false);", "      RAISE;") },
  ];

  it("the unmutated migration passes every probe", async () => {
    const db = await bootEvidence(["M1"]);
    const out = await probe(db);
    await db.close();
    expect(Object.entries(out).filter(([, ok]) => !ok).map(([k]) => k)).toEqual([]);
  }, 60_000);

  for (const c of cases) {
    it(`mutation: ${c.name} is noticed by "${c.breaks}"`, async () => {
      const mutate: Mutator = (k, sql) => { const out = c.mutate(sql); expect(out, "mutation did not change the SQL").not.toBe(sql); return out; };
      const db = await bootEvidence(["M1"], mutate);
      let result: Record<string, boolean>;
      try { result = await probe(db); } catch { result = { [c.breaks]: false }; }
      await db.close();
      expect(result[c.breaks]).toBe(false);
    }, 60_000);
  }
});
