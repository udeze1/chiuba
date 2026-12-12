// OW-92 Stages 5-6 (2026-11-24): READ-ONLY probe. Applies the SHIPPED reconciliation logic (shapeProblem, shouldEvaluateForUnbalancedCheck, findDerivationBreaks from src/lib/reconciliation.ts) to Chiuba-dev data
// WITHOUT running a reconciliation run (which writes runs, items and mismatches). Only SELECT calls are made; the script refuses to run against any project other than Chiuba-dev. Output: JSON to stdout.
import "dotenv/config";
import { supabase } from "../src/lib/supabase";
import { shapeProblem, shouldEvaluateForUnbalancedCheck, findDerivationBreaks } from "../src/lib/reconciliation";

if (!(process.env.SUPABASE_URL ?? "").includes("//pjvspgmciblnmmulkena.")) { console.error("refusing: not Chiuba-dev"); process.exit(2); }

async function pages<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []; for (let from = 0; ; from += 1000) { const { data, error } = await read(from, from + 999); if (error) throw new Error(error.message); out.push(...(data ?? [])); if ((data ?? []).length < 1000) break; } return out;
}

async function main() {
  // test users, as the shipped check defines them (ZZ_TEST profiles and the system test-origin marker)
  const testIds = new Set<string>();
  for (const p of await pages((f, t) => supabase.from("profiles").select("user_id").ilike("full_name", "ZZ_TEST%").order("user_id").range(f, t))) testIds.add((p as any).user_id);
  try { for (const p of await pages((f, t) => supabase.from("profiles").select("user_id").eq("is_test_origin", true).order("user_id").range(f, t))) testIds.add((p as any).user_id); } catch { /* marker not installed */ }
  const { data: mirror } = await supabase.from("accounts").select("id").eq("account_type", "mfb_mirror").maybeSingle();
  const mirrorId = (mirror as any)?.id ?? null;

  const txs = await pages((f, t) => supabase.from("transactions").select("id, reference, transaction_type, total_amount, status, initiated_by, metadata, created_at").eq("status", "success").order("created_at").order("id").range(f, t));
  const entries = await pages((f, t) => supabase.from("ledger_entries").select("id, account_id, transaction_id, entry_type, amount, balance_before, balance_after, created_at").order("id").range(f, t));
  const byTx = new Map<string, any[]>(); for (const e of entries as any[]) { const l = byTx.get(e.transaction_id) ?? []; l.push(e); byTx.set(e.transaction_id, l); }

  const shape: Record<string, { evaluated: number; problems: number; ref_fixture_like: number; sample: string[] }> = {};
  let evaluated = 0, problems = 0, excluded = 0;
  for (const tx of txs as any[]) {
    if (!shouldEvaluateForUnbalancedCheck(tx, testIds)) { excluded++; continue; }
    evaluated++;
    const rows = (byTx.get(tx.id) ?? []).filter((r) => r.account_id !== mirrorId);
    const p = shapeProblem(tx, rows.map((r) => ({ id: r.id, entry_type: r.entry_type, amount: r.amount, account_id: r.account_id })));
    const k = String(tx.transaction_type); shape[k] ??= { evaluated: 0, problems: 0, ref_fixture_like: 0, sample: [] }; shape[k].evaluated++;
    if (p) { problems++; shape[k].problems++; if (/^(ZZ|T2-|MF-|API-|OA-|HELD-)/i.test(tx.reference ?? "")) shape[k].ref_fixture_like++; if (shape[k].sample.length < 3) shape[k].sample.push(`${tx.reference}: ${p}`.slice(0, 160)); }
  }

  // balance derivation as the shipped ledger_balance check defines it, on the 23 accounts and in total
  const byAcct = new Map<string, any[]>(); for (const e of entries as any[]) { const l = byAcct.get(e.account_id) ?? []; l.push(e); byAcct.set(e.account_id, l); }
  let breaks = 0; const breakKinds: Record<string, number> = {}; const accountsWithBreaks: string[] = [];
  for (const [acct, list] of byAcct) { list.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1)); const b = findDerivationBreaks(list); if (b.length) { breaks += b.length; accountsWithBreaks.push(acct); for (const x of b) breakKinds[x.kind] = (breakKinds[x.kind] ?? 0) + 1; } }

  console.log(JSON.stringify({ testUserIds: testIds.size, successTransactions: txs.length, excludedAsTest: excluded, evaluatedByShippedCheck: evaluated, shapeProblems: problems, shapeByType: shape, derivation: { accountsWithLedger: byAcct.size, breaks, breakKinds, accountsWithBreaks } }, null, 1));
}
main().catch((e) => { console.error(e); process.exit(1); });
