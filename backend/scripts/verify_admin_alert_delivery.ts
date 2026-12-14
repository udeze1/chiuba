import "../tests/guard/assertScriptTarget";
/**
 * Proves a CRITICAL reconciliation alert is handed to the real notification pipeline and then actually DELIVERED to the
 * configured admin destination, with timestamps. It sends a real notification to every active admin of the project it is
 * pointed at, so it is behind the test-target guard (staging only: never production, never the shared development project)
 * and needs --confirm-send. The notification worker must be running against that project.
 *
 *   npx ts-node scripts/verify_admin_alert_delivery.ts --confirm-send [--wait-minutes 10]
 *
 * What it does, and what it cannot do:
 *   1. lists the active admins, so the operator can see WHO will be paged (zero admins is a failure, not a pass);
 *   2. calls alertOpsAdmins("reconciliation_critical_finding", ...) with a payload labelled STAGING ALERT TEST;
 *   3. polls notifications / notification_deliveries for each admin until a delivery reaches "sent" or "delivered", or time runs out;
 *   4. prints per admin: the channel, status, handed-over / sent / delivered timestamps and the lag;
 *   5. exits non-zero unless EVERY active admin has a delivery that reached sent/delivered.
 * A "delivered" row is the provider's receipt. Receipt on the actual phone is confirmed by the admin who holds it: the script
 * prints the exact title to look for, and the operator must record that confirmation; a database row alone is not that proof.
 */
import { supabase } from "../src/lib/supabase";
import { alertOpsAdmins } from "../src/lib/opsAlerts";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function main() {
  if (!process.argv.includes("--confirm-send")) { console.error("This sends a real notification to every active admin. Re-run with --confirm-send on the approved staging project."); process.exit(2); }
  const waitArg = process.argv.indexOf("--wait-minutes");
  const waitMs = (waitArg > -1 ? Number(process.argv[waitArg + 1]) || 10 : 10) * 60_000;
  const project = (process.env.SUPABASE_URL ?? "").replace(/^https?:\/\//, "").split(".")[0];

  const { data: admins, error } = await supabase.from("admin_users").select("user_id").eq("is_active", true);
  if (error || !admins) { console.error("Could not read admin_users:", error?.message); process.exit(1); }
  console.log(`Project ${project}: ${admins.length} active admin(s) will be paged.`);
  if (admins.length === 0) { console.error("FAIL: there is no active admin to receive a critical alert."); process.exit(1); }

  const marker = `STAGING-ALERT-TEST-${Date.now()}`;
  const handedOverAt = new Date();
  const result = await alertOpsAdmins("reconciliation_critical_finding", { runId: marker, runType: "staging_alert_test", criticalCount: 1, mismatchCount: 1, note: "Controlled test of the admin alert path. No customer money is involved." });
  console.log(`Handed over at ${handedOverAt.toISOString()}:`, JSON.stringify(result));
  if (!result.reachedAnyone) { console.error("FAIL: the alert reached nobody."); process.exit(1); }

  const deadline = Date.now() + waitMs;
  const done = new Map<string, { channel: string; status: string; sent_at: string | null; delivered_at: string | null; created_at: string }>();
  while (Date.now() < deadline && done.size < admins.length) {
    for (const a of admins) {
      if (done.has(a.user_id)) continue;
      const { data: notes } = await supabase.from("notifications").select("id, created_at").eq("user_id", a.user_id).eq("event_type", "reconciliation_critical_finding").gte("created_at", handedOverAt.toISOString()).order("created_at", { ascending: false }).limit(1);
      const note = notes?.[0];
      if (!note) continue;
      const { data: deliveries } = await supabase.from("notification_deliveries").select("channel, status, sent_at, delivered_at, created_at").eq("notification_id", note.id).order("created_at", { ascending: true });
      const reached = (deliveries ?? []).find(d => d.status === "sent" || d.status === "delivered");
      if (reached) done.set(a.user_id, reached as never);
    }
    if (done.size < admins.length) await sleep(10_000);
  }

  let failures = 0;
  for (const a of admins) {
    const d = done.get(a.user_id);
    if (!d) { failures++; console.log(`FAIL  admin ${a.user_id}: no delivery reached sent/delivered within ${waitMs / 60_000} min`); continue; }
    const lag = d.sent_at ? Math.round((Date.parse(d.sent_at) - handedOverAt.getTime()) / 1000) : null;
    console.log(`PASS  admin ${a.user_id}: ${d.channel} ${d.status} | sent ${d.sent_at} | delivered ${d.delivered_at ?? "(no receipt yet)"} | ${lag === null ? "?" : lag + " s after hand-over"}`);
  }
  console.log(`\nOperator: confirm on each admin device that a CRITICAL notification for run ${marker} arrived, and record the time it arrived.`);
  console.log(failures === 0 ? "DELIVERY ROWS COMPLETE for every active admin (device receipt still needs the operator's confirmation)." : `${failures} admin(s) did NOT receive it: the alert path is not verified.`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch(err => { console.error(err); process.exit(1); });
