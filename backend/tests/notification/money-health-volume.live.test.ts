import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// R-3: the money-notification health check must find a stuck money notification WHATEVER the volume of healthy ones around it. Before the fix it read one unordered page of 500 rows and only then
// discarded the delivered ones, so on a busy system the stuck one was usually not read at all. Here the window holds many more than 500 delivered notifications; a stuck one is placed at the
// NEWEST end, one at the OLDEST end and one in the middle. Real PostgreSQL. Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { runMoneyNotificationHealthCheck, HEALTH_PAGE_SIZE } from "../../src/lib/notificationDeliveryHealth";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split(String.fromCharCode(13)).join("").trim();
const openAlerts = (id: string) => Number(sql(`select count(*) from system_events_aggregated where event_type='money_notification_undelivered' and entity_id='${id}' and status='open'`));

function seed(label: string, delivered: number, minutesAgo: number, spreadMinutes: number, stuck: boolean) {
  const user = sql("select id from users limit 1");
  const tag = `${label}-${randomUUID().slice(0, 8)}`;
  sql(`insert into notifications (user_id, event_type, category, priority, template_id, rendered_copy, status, dedup_key, created_at, updated_at)
       select '${user}', 'MM-01', 'payouts', 'high', 'zz', 'zz', 'completed', '${tag}-' || g, now() - interval '${minutesAgo} minutes' - (g * interval '${spreadMinutes} seconds') / ${Math.max(delivered, 1)}, now()
       from generate_series(1, ${delivered}) g`);
  sql(`insert into notification_deliveries (notification_id, channel, channel_role, status, attempt_number) select id, 'push', 'primary', 'delivered', 1 from notifications where dedup_key like '${tag}-%'`);
  if (!stuck) return null;
  return sql(`insert into notifications (user_id, event_type, category, priority, template_id, rendered_copy, status, dedup_key, created_at, updated_at) values ('${user}', 'MM-01', 'payouts', 'high', 'zz', 'zz', 'queued', '${tag}-STUCK', now() - interval '${minutesAgo + 1} minutes', now()) returning id`).split("\n")[0];
}

d("money-notification health check at volume (real database)", () => {
  it("finds stuck notifications at the newest, middle and oldest end of a window holding more than a page of delivered ones, raises exactly one alert each, and a repeat or a concurrent run raises none more", async () => {
    // a window busier than one page: 1,300 delivered, spread over about 20 hours, plus three stuck ones placed across it
    seed("vol-bulk", 1300, 60, 20 * 3600, false);
    const newest = seed("vol-new", 3, 35, 60, true)!;           // 36 min old: just past the 30-minute threshold (the newest end of the examined window)
    const middle = seed("vol-mid", 3, 10 * 60, 60, true)!;      // about 10 hours old
    const oldest = seed("vol-old", 3, 46 * 60, 60, true)!;      // about 46 hours old, inside the 48-hour lookback
    expect(Number(sql("select count(*) from notifications where priority in ('high','critical') and created_at between now() - interval '48 hours' and now() - interval '30 minutes'"))).toBeGreaterThan(HEALTH_PAGE_SIZE);

    const first = await runMoneyNotificationHealthCheck();
    expect(first.errors).toEqual([]); expect(first.success).toBe(true);
    for (const id of [newest, middle, oldest]) expect(openAlerts(id), id).toBe(1);

    const again = await runMoneyNotificationHealthCheck(); expect(again.success).toBe(true);
    await Promise.all([runMoneyNotificationHealthCheck(), runMoneyNotificationHealthCheck()]);
    for (const id of [newest, middle, oldest]) expect(openAlerts(id), `${id} after repeat and concurrent runs`).toBe(1);   // never duplicated
  }, 240_000);

  it("a delivered notification never raises an alert, and a dead-lettered one is left to the queue's own alert", async () => {
    const user = sql("select id from users limit 1"); const tag = `vol-ok-${randomUUID().slice(0, 8)}`;
    const delivered = sql(`insert into notifications (user_id, event_type, category, priority, template_id, rendered_copy, status, dedup_key, created_at, updated_at) values ('${user}', 'MM-01', 'payouts', 'high', 'zz', 'zz', 'completed', '${tag}-D', now() - interval '2 hours', now()) returning id`).split("\n")[0];
    sql(`insert into notification_deliveries (notification_id, channel, channel_role, status, attempt_number) values ('${delivered}', 'push', 'primary', 'delivered', 1)`);
    const dead = sql(`insert into notifications (user_id, event_type, category, priority, template_id, rendered_copy, status, dedup_key, created_at, updated_at) values ('${user}', 'MM-01', 'payouts', 'critical', 'zz', 'zz', 'dead_letter', '${tag}-X', now() - interval '2 hours', now()) returning id`).split("\n")[0];
    await runMoneyNotificationHealthCheck();
    expect(openAlerts(delivered)).toBe(0); expect(openAlerts(dead)).toBe(0);
  }, 240_000);
});
