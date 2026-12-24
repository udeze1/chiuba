/**
 * CHiUBA: read-only check of the dashboard's REVENUE and TPV definitions.
 *
 * Compares what financial_metrics reports (sum of successful `fee` transactions)
 * with what the ledger says chiuba_operating actually earned, and shows what
 * the transaction-volume number is made of. SELECT only: it writes nothing.
 *
 * Run: npx ts-node --transpile-only scripts/verify_dashboard_revenue_tpv_readonly.ts [days]
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { supabase } from "../src/lib/supabase";

const days = Number(process.argv[2] ?? 30);
const since = new Date(Date.now() - days * 86_400_000).toISOString();

async function page<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const sum = (rows: { amount?: number | null; total_amount?: number | null }[], k: "amount" | "total_amount") =>
  rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);

async function main() {
  console.log(`=== Revenue / TPV check, last ${days} days (since ${since}) — read only ===\n`);

  const txs = await page<{ id: string; transaction_type: string; status: string; total_amount: number; created_at: string }>(
    (f, t) => supabase.from("transactions").select("id, transaction_type, status, total_amount, created_at").gte("created_at", since).order("created_at").order("id").range(f, t) as never);
  console.log(`transactions in window: ${txs.length} (a single un-paged select returns at most 1,000)`);

  const byType: Record<string, { n: number; v: number }> = {};
  for (const t of txs.filter((x) => x.status === "success")) {
    byType[t.transaction_type] ??= { n: 0, v: 0 };
    byType[t.transaction_type].n++;
    byType[t.transaction_type].v += Number(t.total_amount ?? 0);
  }
  console.log("\nSuccessful transactions by type (count, ₦):");
  for (const [k, v] of Object.entries(byType).sort((a, b) => b[1].v - a[1].v)) console.log(`  ${k.padEnd(28)} ${String(v.n).padStart(6)}  ${v.v.toLocaleString()}`);
  const tpvAll = Object.values(byType).reduce((s, v) => s + v.v, 0);
  console.log(`  ${"ALL (what financial_metrics.transaction_volume sums)".padEnd(28)} ${tpvAll.toLocaleString()}`);

  const feeTxs = txs.filter((t) => t.transaction_type === "fee" && t.status === "success");
  const feeTotal = sum(feeTxs as never, "total_amount");
  console.log(`\nfinancial_metrics-style revenue (success fee txs): ${feeTxs.length} txs, ₦${feeTotal.toLocaleString()}`);

  const { data: op } = await supabase.from("accounts").select("id, balance").eq("account_type", "chiuba_operating").eq("account_status", "active").maybeSingle();
  if (!op) { console.log("\nNo active chiuba_operating account found: cannot reconcile revenue to the ledger."); return; }
  const entries = await page<{ transaction_id: string; entry_type: string; amount: number; description: string | null; created_at: string }>(
    (f, t) => supabase.from("ledger_entries").select("transaction_id, entry_type, amount, description, created_at").eq("account_id", op.id).gte("created_at", since).order("created_at").order("id").range(f, t) as never);
  const feeIds = new Set(feeTxs.map((t) => t.id));
  const credits = entries.filter((e) => e.entry_type === "credit");
  const debits = entries.filter((e) => e.entry_type === "debit");
  const revCredits = credits.filter((e) => /Platform fee revenue/i.test(e.description ?? ""));
  const revReversals = debits.filter((e) => /revenue reversed/i.test(e.description ?? ""));
  const otherDebits = debits.filter((e) => !/revenue reversed/i.test(e.description ?? ""));
  console.log(`\nchiuba_operating ledger (balance now ₦${Number(op.balance).toLocaleString()}), ${entries.length} entries in window:`);
  console.log(`  fee revenue credits              ${revCredits.length}  ₦${sum(revCredits, "amount").toLocaleString()}`);
  console.log(`  fee revenue reversals (debits)   ${revReversals.length}  ₦${sum(revReversals, "amount").toLocaleString()}`);
  console.log(`  other debits (platform expenses) ${otherDebits.length}  ₦${sum(otherDebits, "amount").toLocaleString()}`);
  console.log(`  other credits                    ${credits.length - revCredits.length}  ₦${sum(credits.filter((e) => !revCredits.includes(e)), "amount").toLocaleString()}`);
  const netRevenueLedger = sum(revCredits, "amount") - sum(revReversals, "amount");
  console.log(`\nLEDGER gross revenue ₦${sum(revCredits, "amount").toLocaleString()}  | net of fee reversals ₦${netRevenueLedger.toLocaleString()}`);
  console.log(`METRIC revenue        ₦${feeTotal.toLocaleString()}  | difference (metric − ledger gross) ₦${(feeTotal - sum(revCredits, "amount")).toLocaleString()}`);

  const creditedFeeIds = new Set(revCredits.map((e) => e.transaction_id));
  const feeTxNoCredit = feeTxs.filter((t) => !creditedFeeIds.has(t.id));
  const creditNoFeeTx = revCredits.filter((e) => !feeIds.has(e.transaction_id));
  console.log(`\nfee txs with NO matching operating credit: ${feeTxNoCredit.length} (₦${sum(feeTxNoCredit as never, "total_amount").toLocaleString()})`);
  console.log(`operating revenue credits with NO success fee tx: ${creditNoFeeTx.length} (₦${sum(creditNoFeeTx, "amount").toLocaleString()})`);

  const reversedFeeTx = txs.filter((t) => t.transaction_type === "fee_reversal" && t.status === "success");
  console.log(`fee_reversal txs (success): ${reversedFeeTx.length}, ₦${sum(reversedFeeTx as never, "total_amount").toLocaleString()}`);
}
main().catch((e) => { console.error("failed:", (e as Error).message); process.exitCode = 1; });
