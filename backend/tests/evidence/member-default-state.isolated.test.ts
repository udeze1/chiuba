import { describe, it, expect } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { bootBase, upSql, downSql, world, type MigKey } from "./harness";

// Stage 1 / M5 (20261031110000_evidence_member_default_state): found by the real-PostgreSQL monitoring test. The live group_members.payout_amount
// DEFAULTS to 0, so every member created after installation looked like an unexplained divergence to the M2b check. Real PostgreSQL engine (PGlite),
// with the live column default reproduced.

const KEYS: MigKey[] = ["M1", "M2a", "M2b", "M2bBaseline"];
async function boot(withM5: boolean): Promise<PGlite> {
  const db = await bootBase();
  await db.exec("ALTER TABLE public.group_members ALTER COLUMN payout_amount SET DEFAULT 0");          // as on Chiuba-dev
  for (const k of KEYS) await db.exec(upSql(k));
  if (withM5) await db.exec(upSql("M5"));
  return db;
}
const findings = async (db: PGlite) => {
  const run = (await world(db).one<{ r: string }>("SELECT public.run_evidence_divergence_check() AS r")).r;
  return world(db).rows("SELECT source_table, kind FROM evidence_divergence_findings WHERE run_id = $1 AND source_table = 'group_members'", [run]);
};
const replica = async (db: PGlite, q: string) => { await db.exec("SET session_replication_role = replica"); await db.exec(q); await db.exec("SET session_replication_role = origin"); };

describe("M5: members created after installation", () => {
  it("BEFORE M5 (the defect): a new member with the column default is reported as an unexplained divergence", async () => {
    const db = await boot(false); const w = world(db); const g = await w.group(); await w.member(g);
    expect(await findings(db)).toEqual([{ source_table: "group_members", kind: "unexplained_divergence" }]);
    await db.close();
  }, 60_000);

  it("AFTER M5: a new member (amount 0) and a member with a NULL amount are consistent; no false alarm", async () => {
    const db = await boot(true); const w = world(db); const g = await w.group(); const m = await w.member(g); const m2 = await w.member(g);
    await replica(db, `UPDATE group_members SET payout_amount = NULL WHERE id = '${m2.id}'`);
    expect(await findings(db)).toEqual([]);
    expect(m.id).not.toBe(m2.id);
    await db.close();
  }, 60_000);

  it("AFTER M5: a member that carries a position, a collected payout or an amount WITHOUT any event is still reported", async () => {
    const db = await boot(true); const w = world(db); const g = await w.group();
    const a = await w.member(g), b = await w.member(g), c = await w.member(g);
    await replica(db, `UPDATE group_members SET payout_position = 4 WHERE id = '${a.id}'`);
    await replica(db, `UPDATE group_members SET payout_collected = true WHERE id = '${b.id}'`);
    await replica(db, `UPDATE group_members SET payout_amount = 500 WHERE id = '${c.id}'`);
    const f = await findings(db);
    expect(f).toHaveLength(3); expect(f.every(x => x.kind === "unexplained_divergence")).toBe(true);
    await db.close();
  }, 60_000);

  it("AFTER M5: a member WITH events is still compared to its latest event (drift is reported, an ordinary captured change is not)", async () => {
    const db = await boot(true); const w = world(db); const g = await w.group(); const m = await w.member(g);
    await db.exec(`UPDATE group_members SET payout_position = 2 WHERE id = '${m.id}'`);          // captured: position_assigned
    expect(await findings(db)).toEqual([]);
    await replica(db, `UPDATE group_members SET payout_position = 8 WHERE id = '${m.id}'`);       // not captured
    expect(await findings(db)).toEqual([{ source_table: "group_members", kind: "unexplained_divergence" }]);
    await db.close();
  }, 60_000);

  it("a member whose capture failed is classed as a KNOWN capture failure, not unexplained", async () => {
    const db = await boot(true); const w = world(db); const g = await w.group(); const m = await w.member(g);
    await db.exec("ALTER TABLE public.group_schedule_events ADD CONSTRAINT zz_fail CHECK (event_type <> 'payout_recorded') NOT VALID");
    await db.exec(`UPDATE group_members SET payout_collected = true, payout_amount = 100 WHERE id = '${m.id}'`);
    expect(await findings(db)).toEqual([{ source_table: "group_members", kind: "known_capture_failure" }]);
    await db.close();
  }, 60_000);

  it("rollback restores the M2b body exactly; re-apply is identical; ownership, search_path and privileges are unchanged", async () => {
    const db = await boot(true); const w = world(db);
    const info = () => w.one<any>("SELECT md5(prosrc) AS h, prosecdef, array_to_string(proconfig, ',') AS cfg, has_function_privilege('service_role', oid, 'EXECUTE') AS svc, has_function_privilege('anon', oid, 'EXECUTE') AS anon FROM pg_proc WHERE proname = 'evidence_check_members'");
    const m5 = await info(); await db.exec(downSql("M5")); const back = await info();
    const ref = await boot(false); const refInfo = await world(ref).one<any>("SELECT md5(prosrc) AS h FROM pg_proc WHERE proname = 'evidence_check_members'");
    expect(back.h).toBe(refInfo.h); expect(m5.h).not.toBe(back.h);
    expect(m5).toMatchObject({ prosecdef: true, cfg: "search_path=pg_catalog, public, pg_temp", svc: true, anon: false });
    await db.exec(upSql("M5")); expect((await info()).h).toBe(m5.h);
    await ref.close(); await db.close();
  }, 90_000);
});
