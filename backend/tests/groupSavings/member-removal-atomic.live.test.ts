import { describe, it, expect, vi, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

// PILLAR 5 / FI-048 fix: removing a non-leader is ONE atomic, serialised database operation (proposed migration 20261201100000_remove_member_atomic), on a DISPOSABLE database with the function installed.
const URL_ = process.env.SUPABASE_URL ?? "";
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(URL_) && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
const h = vi.hoisted(() => ({ events: [] as { eventType: string; aggregateId?: string; payload: any }[] }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { h.events.push(e); return { id: "evt" }; } }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/predictions", () => ({ resolveLatestPredictionForEntity: async () => undefined }));
vi.mock("../../src/lib/decisionSnapshots", () => ({ decideSuccessor: async () => ({ successor: null, snapshotFailure: null }) }));
vi.mock("../../src/lib/decisionSnapshotGaps", () => ({ recordLeaderRemovalSnapshotGap: async () => undefined }));

import { removeDefaultingMember } from "../../src/lib/groupMembership";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const first = (q: string) => sql(q).split("\n")[0];
const rnd = () => Math.random().toString(36).slice(2, 8);
const mkUser = () => first("with a as (insert into auth.users(id) values (gen_random_uuid()) returning id) insert into public.users (id, phone_number) select id, '+23480' || floor(random()*100000000)::text from a returning id");
function world() {
  const users = [mkUser(), mkUser(), mkUser()];
  const g = first(`insert into groups (name, created_by, contribution_amount, contribution_frequency, start_date, status, current_cycle, current_member_count, max_members, total_cycles_planned) values ('ZZ_P5R_${rnd()}', '${users[0]}', 1000, 'weekly', '2026-11-01', 'active', 1, 3, 5, 3) returning id`);
  const mids = users.map((u, i) => first(`insert into group_members (group_id, user_id, role, status, payout_position) values ('${g}', '${u}', '${i === 0 ? "leader" : "member"}', 'active', ${i + 1}) returning id`));
  return { g, users, mids };
}
const counts = (g: string) => sql(`select current_member_count || '|' || coalesce(total_defaults,0) from groups where id='${g}'`).split("|").map(Number);
beforeAll(() => { if (LOCAL) sql("create table if not exists zz_live_marker (id int)"); });

d("FI-048 fixed: atomic removal of a non-leader", () => {
  it("P0 PRECONDITION: the function exists and is executable by service_role only", () => {
    expect(sql("select count(*) from pg_proc where proname='remove_member_atomic' and prosecdef")).toBe("1");
    expect(sql("select has_function_privilege('service_role','public.remove_member_atomic(uuid,uuid,text)','execute')::text || has_function_privilege('anon','public.remove_member_atomic(uuid,uuid,text)','execute')::text || has_function_privilege('authenticated','public.remove_member_atomic(uuid,uuid,text)','execute')::text")).toBe("truefalsefalse");
  });

  it("the same member removed by three overlapping runs: counts right (member count 2, defaults 1) and the removal is announced ONCE to the removed member and once per remaining member", async () => {
    const w = world(); h.events.length = 0;
    await Promise.all([1, 2, 3].map(() => removeDefaultingMember({ groupId: w.g, memberId: w.mids[2], reason: "p5 atomic test" })));
    expect(sql(`select status from group_members where id='${w.mids[2]}'`)).toBe("removed");
    expect(counts(w.g)).toEqual([2, 1]);
    const toRemoved = h.events.filter(e => e.eventType === "member_removed" && e.payload?.groupId === w.g && e.payload?.isRemovedMember).length;
    const toRemaining = h.events.filter(e => e.eventType === "member_removed" && e.payload?.groupId === w.g && !e.payload?.isRemovedMember).length;
    expect(toRemoved).toBe(1); expect(toRemaining).toBe(2);
  });

  it("two DIFFERENT members removed at the same moment, six attempts: no group-count update is ever lost (count 1, defaults 2 each time)", async () => {
    for (let n = 0; n < 6; n++) {
      const w = world();
      await Promise.all([removeDefaultingMember({ groupId: w.g, memberId: w.mids[1], reason: "p5 atomic test" }), removeDefaultingMember({ groupId: w.g, memberId: w.mids[2], reason: "p5 atomic test" })]);
      expect(counts(w.g)).toEqual([1, 2]);
      expect(sql(`select count(*) from group_members where group_id='${w.g}' and status='active'`)).toBe("1");
    }
  });

  it("replay after removal changes nothing; a leader is refused by the function (the succession path stays the only way); a member of another group or an unknown group is not found", () => {
    const w = world(); const other = world();
    expect(sql(`select public.remove_member_atomic('${w.g}','${w.mids[1]}','p5 test')`)).toBe("ok");
    expect(sql(`select public.remove_member_atomic('${w.g}','${w.mids[1]}','p5 test')`)).toBe("already_removed");
    expect(counts(w.g)).toEqual([2, 1]);
    expect(sql(`select public.remove_member_atomic('${w.g}','${w.mids[0]}','p5 test')`)).toBe("is_leader");
    expect(sql(`select status from group_members where id='${w.mids[0]}'`)).toBe("active");
    expect(sql(`select public.remove_member_atomic('${w.g}','${other.mids[1]}','p5 test')`)).toBe("not_found");
    expect(sql(`select status from group_members where id='${other.mids[1]}'`)).toBe("active");
    expect(sql(`select public.remove_member_atomic(gen_random_uuid(),'${w.mids[2]}','p5 test')`)).toBe("not_found");
  });

  it("the removal keeps the reason and the system actor and is recorded in the append-only membership history", () => {
    const w = world(); sql(`select public.remove_member_atomic('${w.g}','${w.mids[2]}','2 consecutive missed contributions')`);
    expect(sql(`select removal_reason || '|' || (removed_by is null)::text from group_members where id='${w.mids[2]}'`)).toBe("2 consecutive missed contributions|true");
    expect(Number(sql(`select count(*) from group_member_status_history where member_id='${w.mids[2]}' and group_id='${w.g}'`))).toBeGreaterThanOrEqual(2);
  });
});
