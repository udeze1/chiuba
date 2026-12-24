import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";
import { GROUP_LIMITS } from "../../src/config/groupSavingsConfig";

// The leadership-limit trigger (supabase/migrations/20261028150000_leadership_cap_guard.sql, the version applied to Chiuba-dev
// on 2026-10-30), tested on a REAL PostgreSQL engine (PGlite, in-process, nothing on disk or network) against the LIVE
// definitions of every function that can make someone a leader (tests/fixtures/groups/live_group_rpcs.sql, read from
// Chiuba-dev's catalog, read-only). This file never touches a hosted database; the hosted application was verified separately.
//
// What this file proves: the trigger's rule on every route into leadership, that a refusal rolls the whole calling function
// back, that legitimate changes and pre-existing data are untouched, and that the rollback script removes it. What it CANNOT
// prove: that two SIMULTANEOUS requests are serialised by the per-person lock. PGlite is one session, so there is no overlap.
// That part is leadership-cap.live.test.ts, which needs a multi-connection database (local PostgreSQL), not the shared project.

const FIX = path.join(__dirname, "..", "fixtures");
const SUPABASE = path.join(__dirname, "..", "..", "..", "supabase");
// The applied migration is authoritative; its rollback lives in supabase/proposed/ on purpose (a .sql file in migrations/ is applied by the CLI).
const UP = fs.readFileSync(path.join(SUPABASE, "migrations", "20261028150000_leadership_cap_guard.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(SUPABASE, "proposed", "20261028150000_leadership_cap_guard.down.sql"), "utf8");
const CAP = GROUP_LIMITS.MAX_GROUPS_LED_BY_USER;

async function boot(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(fs.readFileSync(path.join(FIX, "ledger", "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "groups", "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "groups", "live_group_rpcs.sql"), "utf8"));
  return db;
}

let n = 0;
function world(db: PGlite) {
  const uuid = async () => (await db.query<{ u: string }>(`SELECT gen_random_uuid() AS u`)).rows[0].u;
  const group = async (creator: string) => {
    const id = await uuid();
    await db.query(`SELECT create_group_with_pool($1, $2, $3, 1000, 'weekly', 5, '2026-11-01', $4, $5)`, [id, `G${++n}`, creator, `POOL${n}-${Math.random().toString(36).slice(2, 7)}`, `INV${n}`]);
    return id;   // the creator is now its active leader
  };
  const member = async (g: string, u: string, status = "active", role = "member") =>
    (await db.query<{ id: string }>(`INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1, $2, $3::member_role, $4::member_status) RETURNING id`, [g, u, role, status])).rows[0].id;
  const rowOf = async (g: string, u: string) => (await db.query<{ id: string }>(`SELECT id FROM group_members WHERE group_id = $1 AND user_id = $2`, [g, u])).rows[0].id;
  // live leadership: active leader rows of groups that are not dissolved (the approved rule)
  const led = async (u: string) => Number((await db.query<{ c: number }>(`SELECT count(*) AS c FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.user_id = $1 AND gm.role = 'leader' AND gm.status = 'active' AND g.status <> 'dissolved'`, [u])).rows[0].c);
  const leaders = async (g: string) => (await db.query<{ user_id: string }>(`SELECT user_id FROM group_members WHERE group_id = $1 AND role = 'leader' AND status = 'active' ORDER BY user_id`, [g])).rows.map(r => r.user_id);
  const refused = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return (e as Error).message; } };
  const call = async (sql: string, p: unknown[]) => (await db.query<{ r: string }>(`SELECT ${sql} AS r`, p)).rows[0].r;
  return { uuid, group, member, rowOf, led, leaders, refused, call };
}

describe("before the trigger: the check-then-act window", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await boot(); w = world(db); }, 60_000);
  afterAll(async () => { await db.close(); });

  it("models the interleaving: both pre-checks pass, then both hand-overs land, and the person leads 3 against a limit of 2", async () => {
    const [la, lb, target] = [await w.uuid(), await w.uuid(), await w.uuid()];
    await w.group(target);                                                    // target already leads 1
    const ga = await w.group(la), gb = await w.group(lb);
    const ta = await w.member(ga, target), tb = await w.member(gb, target);
    const seenByA = await w.led(target), seenByB = await w.led(target);       // what each application check read
    expect(seenByA).toBeLessThan(CAP); expect(seenByB).toBeLessThan(CAP);     // both would allow it
    expect(await w.call(`transfer_group_leadership_atomic($1, $2, $3)`, [ga, await w.rowOf(ga, la), ta])).toBe("ok");
    expect(await w.call(`transfer_group_leadership_atomic($1, $2, $3)`, [gb, await w.rowOf(gb, lb), tb])).toBe("ok");
    expect(await w.led(target)).toBe(CAP + 1);                                // the defect: the database itself never refuses
  });
});

describe("with the trigger", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await boot(); w = world(db); await db.exec(UP); }, 60_000);
  afterAll(async () => { await db.close(); });

  const setup = async () => {
    const [p, other] = [await w.uuid(), await w.uuid()];
    await w.group(p); await w.group(p);                                       // p leads CAP (2) groups
    const g = await w.group(other);
    const pRow = await w.member(g, p);                                        // p is an ordinary active member of a third group
    return { p, other, g, pRow, otherRow: await w.rowOf(g, other) };
  };

  it("the limit in the trigger equals the application's limit", () => {
    expect(UP).toMatch(new RegExp(`enforce_leadership_cap\\(${CAP}\\)`));
  });

  it("route 1, hand-over: refused, the whole function rolls back, the original leader stays", async () => {
    const s = await setup();
    const msg = await w.refused(() => w.call(`transfer_group_leadership_atomic($1, $2, $3)`, [s.g, s.otherRow, s.pRow]));
    expect(msg).toMatch(/leadership_limit/);
    expect(await w.leaders(s.g)).toEqual([s.other]);
    expect(await w.led(s.p)).toBe(CAP);
  });

  it("route 2, group creation: refused, and no half-created group is left", async () => {
    const s = await setup();
    const before = Number((await db.query<{ c: number }>(`SELECT count(*) AS c FROM groups`)).rows[0].c);
    const msg = await w.refused(() => w.group(s.p));
    expect(msg).toMatch(/leadership_limit/);
    expect(Number((await db.query<{ c: number }>(`SELECT count(*) AS c FROM groups`)).rows[0].c)).toBe(before);
  });

  it("route 3, leader leaves with a successor: refused, the leader has not left", async () => {
    const s = await setup();
    const msg = await w.refused(() => w.call(`leave_group_with_succession_atomic($1, $2, $3)`, [s.g, s.otherRow, s.pRow]));
    expect(msg).toMatch(/leadership_limit/);
    const { rows } = await db.query<{ status: string; role: string }>(`SELECT status, role FROM group_members WHERE id = $1`, [s.otherRow]);
    expect(rows[0]).toEqual({ status: "active", role: "leader" });
  });

  it("route 4, leader removed with a successor: refused, the leader has not been removed", async () => {
    const s = await setup();
    const msg = await w.refused(() => w.call(`remove_leader_with_succession_atomic($1, $2, $3, 'test')`, [s.g, s.otherRow, s.pRow]));
    expect(msg).toMatch(/leadership_limit/);
    const { rows } = await db.query<{ status: string }>(`SELECT status FROM group_members WHERE id = $1`, [s.otherRow]);
    expect(rows[0].status).toBe("active");
  });

  it("route 5, a direct role change (the migration's designated leader): refused", async () => {
    const s = await setup();
    expect(await w.refused(() => db.query(`UPDATE group_members SET role = 'leader' WHERE id = $1`, [s.pRow]))).toMatch(/leadership_limit/);
    expect(await w.led(s.p)).toBe(CAP);
  });

  it("route 6, a member who joins already as an active leader (insert): refused", async () => {
    const s = await setup();
    const g2 = await w.group(await w.uuid());
    expect(await w.refused(() => w.member(g2, s.p, "active", "leader"))).toMatch(/leadership_limit/);
  });

  it("route 7, a leader row that becomes active through a STATUS change (an invited designated leader confirms, or a left leader returns): refused at the limit, allowed below it", async () => {
    const s = await setup();
    const g2 = await w.group(await w.uuid());
    const invited = await w.member(g2, s.p, "invited", "leader");              // inserting a non-active leader row is not leadership yet
    expect(await w.led(s.p)).toBe(CAP);
    expect(await w.refused(() => db.query(`UPDATE group_members SET status = 'active' WHERE id = $1`, [invited]))).toMatch(/leadership_limit/);
    const left = await w.member(await w.group(await w.uuid()), s.p, "left", "leader");
    expect(await w.refused(() => db.query(`UPDATE group_members SET status = 'active' WHERE id = $1`, [left]))).toMatch(/leadership_limit/);
    expect(await w.led(s.p)).toBe(CAP);                                        // nothing leaked through
    const free = await w.uuid();                                               // below the limit the same change is fine
    const ok = await w.member(await w.group(await w.uuid()), free, "invited", "leader");
    expect(await w.refused(() => db.query(`UPDATE group_members SET status = 'active' WHERE id = $1`, [ok]))).toBeNull();
    expect(await w.led(free)).toBe(1);
  });

  it("a hand-over below the limit works through the live function", async () => {
    const [a, b] = [await w.uuid(), await w.uuid()];
    const g = await w.group(a); const bRow = await w.member(g, b);
    expect(await w.call(`transfer_group_leadership_atomic($1, $2, $3)`, [g, await w.rowOf(g, a), bRow])).toBe("ok");
    expect(await w.leaders(g)).toEqual([b]);
  });

  it("succession and removal below the limit still work", async () => {
    const [a, b, c, d] = [await w.uuid(), await w.uuid(), await w.uuid(), await w.uuid()];
    const g1 = await w.group(a); const b1 = await w.member(g1, b);
    expect(await w.call(`leave_group_with_succession_atomic($1, $2, $3)`, [g1, await w.rowOf(g1, a), b1])).toBe("ok");
    expect(await w.leaders(g1)).toEqual([b]);
    const g2 = await w.group(c); const d2 = await w.member(g2, d);
    expect(await w.call(`remove_leader_with_succession_atomic($1, $2, $3, 'missed')`, [g2, await w.rowOf(g2, c), d2])).toBe("ok");
    expect(await w.leaders(g2)).toEqual([d]);
  });

  it("a person at the limit can still hand a group over, then lead another (leadership frees up)", async () => {
    const s = await setup();
    const g1 = (await db.query<{ group_id: string }>(`SELECT group_id FROM group_members WHERE user_id = $1 AND role = 'leader' LIMIT 1`, [s.p])).rows[0].group_id;
    const heir = await w.uuid(); const heirRow = await w.member(g1, heir);
    expect(await w.call(`transfer_group_leadership_atomic($1, $2, $3)`, [g1, await w.rowOf(g1, s.p), heirRow])).toBe("ok");
    expect(await w.led(s.p)).toBe(CAP - 1);
    await expect(db.query(`UPDATE group_members SET role = 'leader' WHERE id = $1`, [s.pRow])).resolves.toBeTruthy();
  });

  it("changes that do not make anyone a leader are never blocked, even for a person at the limit", async () => {
    const s = await setup();
    await expect(db.query(`UPDATE group_members SET payout_position = 1 WHERE id = $1`, [s.pRow])).resolves.toBeTruthy();
    await expect(db.query(`UPDATE group_members SET status = 'left', left_at = now() WHERE id = $1`, [s.pRow])).resolves.toBeTruthy();
    await expect(w.member(s.g, await w.uuid(), "invited")).resolves.toBeTruthy();
    await expect(w.member(s.g, await w.uuid(), "active")).resolves.toBeTruthy();
  });

  it("an existing leader's own row can be updated (same role, same status) without being counted against itself", async () => {
    const s = await setup();
    const lead = (await db.query<{ id: string }>(`SELECT id FROM group_members WHERE user_id = $1 AND role = 'leader' LIMIT 1`, [s.p])).rows[0].id;
    await expect(db.query(`UPDATE group_members SET role = 'leader', status = 'active' WHERE id = $1`, [lead])).resolves.toBeTruthy();
    expect(await w.led(s.p)).toBe(CAP);
  });

  it("demoting then re-promoting within the limit works", async () => {
    const s = await setup();
    const lead = (await db.query<{ id: string }>(`SELECT id FROM group_members WHERE user_id = $1 AND role = 'leader' LIMIT 1`, [s.p])).rows[0].id;
    await db.query(`UPDATE group_members SET role = 'member' WHERE id = $1`, [lead]);
    expect(await w.led(s.p)).toBe(CAP - 1);
    await expect(db.query(`UPDATE group_members SET role = 'leader' WHERE id = $1`, [lead])).resolves.toBeTruthy();
  });

  it("the check ignores other people's leadership and non-active leader rows (left leaders do not count)", async () => {
    const [p, q] = [await w.uuid(), await w.uuid()];
    const g1 = await w.group(p); const g2 = await w.group(p);
    await db.query(`UPDATE group_members SET status = 'left', role = 'member' WHERE group_id = $1 AND user_id = $2`, [g2, p]);   // p now leads 1
    await w.group(q); await w.group(q);                                                       // q is at the limit; irrelevant to p
    const g3 = await w.group(await w.uuid()); const pRow = await w.member(g3, p);
    await expect(db.query(`UPDATE group_members SET role = 'leader' WHERE id = $1`, [pRow])).resolves.toBeTruthy();
    expect(await w.led(p)).toBe(CAP);
    void g1;
  });
});

describe("installing and removing it", () => {
  it("installing it changes no data and does not touch people already over the limit; the down script restores the old behaviour", async () => {
    const db = await boot(); const w = world(db);
    try {
      const p = await w.uuid();
      await w.group(p); await w.group(p); await w.group(p);                  // 3 leaders, created before the trigger exists
      const before = await db.query(`SELECT id, role, status FROM group_members ORDER BY id`);
      await db.exec(UP);
      expect((await db.query(`SELECT id, role, status FROM group_members ORDER BY id`)).rows).toEqual(before.rows);
      expect(await w.led(p)).toBe(3);
      expect(await w.refused(() => w.group(p))).toMatch(/leadership_limit/);   // but cannot become a 4th
      await db.exec(DOWN);
      const gone = await db.query(`SELECT 1 FROM pg_trigger WHERE tgname IN ('trg_enforce_leadership_cap', 'trg_enforce_leadership_cap_on_group_revival')`);
      expect(gone.rows).toHaveLength(0);
      expect((await db.query(`SELECT 1 FROM pg_proc WHERE proname IN ('enforce_leadership_cap', 'enforce_leadership_cap_on_group_revival')`)).rows).toHaveLength(0);
      await expect(w.group(p)).resolves.toBeTruthy();                          // the old behaviour is back
    } finally { await db.close(); }
  }, 60_000);

  it("is idempotent to install twice", async () => {
    const db = await boot();
    try { await db.exec(UP); await expect(db.exec(UP)).resolves.toBeTruthy(); } finally { await db.close(); }
  }, 60_000);
});

describe("the live-group rule in the database: dissolved groups do not consume a slot", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await boot(); w = world(db); await db.exec(UP); }, 60_000);
  afterAll(async () => { await db.close(); });

  const setStatus = (g: string, s: string) => db.query(`UPDATE groups SET status = $2::group_status WHERE id = $1`, [g, s]);
  const statusOf = async (g: string) => (await db.query<{ status: string }>(`SELECT status FROM groups WHERE id = $1`, [g])).rows[0].status;
  const memberRows = async () => JSON.stringify((await db.query(`SELECT id, group_id, user_id, role, status FROM group_members ORDER BY id`)).rows);

  it("a third LIVE group is still refused", async () => {
    const p = await w.uuid(); await w.group(p); await w.group(p);
    expect(await w.refused(() => w.group(p))).toMatch(/leadership_limit/);
  });

  it("a dissolved group beside two live ones is not a reason to refuse: dissolving frees the slot, and the member rows are untouched", async () => {
    const p = await w.uuid(); const g1 = await w.group(p); await w.group(p);
    expect(await w.refused(() => w.group(p))).toMatch(/leadership_limit/);             // at the limit
    const before = await memberRows();
    await setStatus(g1, "dissolved");
    expect(await memberRows()).toBe(before);                                           // history preserved: still leader + active in g1
    expect(await w.refused(() => w.group(p))).toBeNull();                              // the freed slot is usable
    expect(await w.led(p)).toBe(CAP);                                                  // live count back at the limit
  });

  it("a hand-over to someone whose second leadership is a dissolved group succeeds; with two live ones it is refused", async () => {
    const [target, la, lb] = [await w.uuid(), await w.uuid(), await w.uuid()];
    const mine = await w.group(target); const other = await w.group(target);
    await setStatus(other, "dissolved");                                               // target leads 1 live + 1 dissolved
    const ga = await w.group(la); const ta = await w.member(ga, target);
    expect(await w.call(`transfer_group_leadership_atomic($1, $2, $3)`, [ga, await w.rowOf(ga, la), ta])).toBe("ok");
    const gb = await w.group(lb); const tb = await w.member(gb, target);               // target now leads 2 live
    expect(await w.refused(async () => w.call(`transfer_group_leadership_atomic($1, $2, $3)`, [gb, await w.rowOf(gb, lb), tb]))).toMatch(/leadership_limit/);
    expect(await w.leaders(gb)).toEqual([lb]);                                         // whole hand-over rolled back
    void mine;
  });

  it("REACTIVATION cannot bypass the limit: a dissolved group will not come back to any live status while its leader leads two others", async () => {
    const p = await w.uuid(); const dead = await w.group(p); await w.group(p);
    await setStatus(dead, "dissolved");
    await w.group(p);                                                                  // p now leads 2 live (the freed slot reused)
    for (const s of ["forming", "active", "paused", "completed"]) {
      expect(await w.refused(() => setStatus(dead, s))).toMatch(/leadership_limit/);
      expect(await statusOf(dead)).toBe("dissolved");                                  // the refused update changed nothing
    }
  });

  it("reactivation is allowed once the leader has room, and for a group with no active leader", async () => {
    const p = await w.uuid(); const dead = await w.group(p); const live = await w.group(p);
    await setStatus(dead, "dissolved");
    const third = await w.group(p);                                                    // 2 live
    expect(await w.refused(() => setStatus(dead, "active"))).toMatch(/leadership_limit/);
    await setStatus(third, "dissolved");                                               // frees a slot
    expect(await w.refused(() => setStatus(dead, "active"))).toBeNull();
    expect(await statusOf(dead)).toBe("active");
    expect(await w.led(p)).toBe(CAP);
    const q = await w.uuid(); const orphan = await w.group(q);                         // no active leader
    await db.query(`UPDATE group_members SET status = 'left', role = 'member' WHERE group_id = $1`, [orphan]);
    await setStatus(orphan, "dissolved");
    await w.group(q); await w.group(q);
    expect(await w.refused(() => setStatus(orphan, "active"))).toBeNull();
    void live;
  });

  it("a group's other status changes never fire the revival check (only leaving 'dissolved' does)", async () => {
    const p = await w.uuid(); const g = await w.group(p);
    for (const s of ["active", "paused", "completed", "forming"]) expect(await w.refused(() => setStatus(g, s))).toBeNull();
    await setStatus(g, "dissolved");
    await setStatus(g, "dissolved");                                                   // dissolved -> dissolved is not a revival
  });

  it("making someone leader of a DISSOLVED group consumes no slot, even at the limit; reviving that group is then refused", async () => {
    const p = await w.uuid(); await w.group(p); await w.group(p);                      // at the limit
    const other = await w.uuid(); const g = await w.group(other);
    await setStatus(g, "dissolved");
    const pRow = await w.member(g, p);
    expect(await w.refused(() => db.query(`UPDATE group_members SET role = 'leader' WHERE id = $1`, [pRow]))).toBeNull();
    expect(await w.led(p)).toBe(CAP);                                                  // still 2 live
    expect(await w.refused(() => setStatus(g, "active"))).toMatch(/leadership_limit/);
  });

  it("the membership limit is a separate rule and is not part of this trigger (member rows are never refused by it)", async () => {
    const p = await w.uuid(); await w.group(p); await w.group(p);
    for (let i = 0; i < 4; i++) {
      const g = await w.group(await w.uuid());
      expect(await w.refused(() => w.member(g, p))).toBeNull();                         // many active memberships, no leadership: never blocked here
    }
  });

  it("a revival that is refused rolls back the surrounding transaction as a whole", async () => {
    const p = await w.uuid(); const dead = await w.group(p); await setStatus(dead, "dissolved");
    await w.group(p); await w.group(p);
    const other = await w.group(await w.uuid());
    const err = await w.refused(async () => {
      await db.exec("BEGIN");
      try { await setStatus(other, "paused"); await setStatus(dead, "active"); await db.exec("COMMIT"); }
      catch (e) { await db.exec("ROLLBACK"); throw e; }
    });
    expect(err).toMatch(/leadership_limit/);
    expect(await statusOf(other)).toBe("forming");                                     // the earlier change in the same transaction is gone too
    expect(await statusOf(dead)).toBe("dissolved");
  });
});
