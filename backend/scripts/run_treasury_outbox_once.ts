/**
 * OW-90 controlled, manually initiated treasury-outbox run. NOT a scheduler. Does nothing unless told to.
 *
 *   npx tsx scripts/run_treasury_outbox_once.ts --project-ref <ref>                       DRY RUN (default): read-only report, claims nothing
 *   npx tsx scripts/run_treasury_outbox_once.ts --project-ref <ref> --execute --limit 3   process at most 3 eligible intents, then stop
 *
 * Safety: the project ref must equal the one in SUPABASE_URL (a typo can never target another project); --execute needs an explicit --limit
 * (max 25); one pass only (never loops); prints counts and short ids only (no secrets, no customer data); the worker itself uses the
 * claim/lease protocol, so a concurrent scheduler pass cannot double-apply. It never calls a payment provider (the worker module imports none).
 */
import { supabase } from "../src/lib/supabase";
import { processTreasuryEventOutbox, treasuryOutboxAvailable } from "../src/lib/treasury";

const arg = (n: string): string | undefined => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const has = (n: string): boolean => process.argv.includes(n);
const short = (id: string) => String(id).slice(0, 8);

async function snapshot() {
  const db = supabase as any;
  const { data, error } = await db.from("treasury_event_outbox").select("id, event_type, amount, status, mirror_state, attempts, failure_class, created_at, next_attempt_at, claimed_until").order("created_at", { ascending: true }).limit(500);
  if (error) throw new Error("cannot read the outbox: " + error.message);
  const counts: Record<string, number> = {}; for (const r of data) counts[`${r.status}/${r.mirror_state}`] = (counts[`${r.status}/${r.mirror_state}`] ?? 0) + 1;
  return { rows: data as any[], counts };
}

(async () => {
  const url = process.env.SUPABASE_URL ?? ""; const ref = arg("--project-ref"); const execute = has("--execute"); const limit = Number(arg("--limit") ?? "0");
  const urlRef = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(url)?.[1] ?? (/^http:\/\/127\.0\.0\.1/.test(url) ? "local" : "");
  if (!ref || ref !== urlRef) { console.error(`REFUSING: --project-ref must equal the project in SUPABASE_URL (url project: ${urlRef || "unrecognised"}).`); process.exit(2); }
  if (execute && !(Number.isInteger(limit) && limit >= 1 && limit <= 25)) { console.error("REFUSING: --execute needs an explicit --limit between 1 and 25."); process.exit(2); }
  if (!(await treasuryOutboxAvailable())) { console.error("REFUSING: the treasury outbox protocol is not installed on this database (the worker would fall back to the legacy writer)."); process.exit(3); }

  const before = await snapshot();
  console.log(JSON.stringify({ mode: execute ? "EXECUTE" : "DRY-RUN", project: ref, total_intents: before.rows.length, by_status_mirror: before.counts }));
  const eligible = before.rows.filter(r => (r.status === "pending" || r.status === "blocked") && new Date(r.next_attempt_at).getTime() <= Date.now() || (r.status === "claimed" && new Date(r.claimed_until).getTime() < Date.now()));
  console.log(JSON.stringify({ eligible_now: eligible.length, sample: eligible.slice(0, 10).map(r => ({ id: short(r.id), type: r.event_type, amount: r.amount, status: r.status, attempts: r.attempts })) }));
  if (!execute) { console.log("DRY RUN: nothing was claimed or changed."); return; }

  const r = await processTreasuryEventOutbox({ minAgeMs: 0, limit });
  const after = await snapshot();
  const changed = after.rows.filter(a => { const b = before.rows.find(x => x.id === a.id); return !b || b.status !== a.status || b.attempts !== a.attempts || b.mirror_state !== a.mirror_state; });
  console.log(JSON.stringify({ result: { processed: r.processed, failedNow: r.failedNow, blocked: r.blocked, stuckFailed: r.stuckFailed, expiredClaims: r.expiredClaims, gaps: r.gaps, errors: r.errors.map(e => e.slice(0, 160)) }, transitions: changed.map(a => { const b = before.rows.find(x => x.id === a.id); return { id: short(a.id), type: a.event_type, amount: a.amount, from: b ? `${b.status}/${b.mirror_state}` : "new", to: `${a.status}/${a.mirror_state}`, attempts: a.attempts, failure_class: a.failure_class }; }), by_status_mirror_after: after.counts }));
  console.log("ONE PASS COMPLETE. Nothing else was started; no scheduler was enabled.");
})().catch(e => { console.error("ERROR:", String((e as Error).message).slice(0, 300)); process.exit(1); });
