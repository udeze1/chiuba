// READ-ONLY: classifies every pending payout from evidence (lib/payoutBacklog.ts). It writes nothing, retries nothing, releases nothing, cancels nothing, redirects nothing.
// Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx ts-node-script scripts/payout_backlog_review.ts [--project-ref <ref>]
// Prints counts and transaction ids only (no customer details). Exit 0 when nothing is pending, 1 when there is a backlog, 2 on an error.
import { classifyPendingPayouts } from "../src/lib/payoutBacklog";

(async () => {
  const i = process.argv.indexOf("--project-ref");
  if (i >= 0) {
    const ref = process.argv[i + 1]; const url = process.env.SUPABASE_URL ?? "";
    if (!ref || !url.includes(ref)) { console.error("REFUSING: --project-ref does not match SUPABASE_URL"); process.exit(2); }
  }
  const r = await classifyPendingPayouts();
  console.log(JSON.stringify({ total: r.total, byCategory: r.byCategory, errors: r.errors }, null, 1));
  const unrestrictedFirst = r.items.filter(x => x.category === "never_moved_unresolved" || x.category === "ledger_partial");
  if (unrestrictedFirst.length) console.log("NEEDS A PERSON (money may be owed or ledger inconsistent):", unrestrictedFirst.map(x => x.id).join(","));
  for (const cat of Object.keys(r.byCategory)) console.log(cat, "ids:", r.items.filter(x => x.category === cat).map(x => x.id).slice(0, 80).join(","));
  process.exit(r.errors.length ? 2 : r.total > 0 ? 1 : 0);
})().catch(e => { console.error(e.message); process.exit(2); });
