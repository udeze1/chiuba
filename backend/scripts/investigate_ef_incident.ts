/**
 * Read-only forensic investigation of the Emergency Fund incident. ZERO writes.
 * Run: npx ts-node --transpile-only scripts/investigate_ef_incident.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";

const GROUP_NAME = "ZZ_TEST_GROUP_EFROUTE_a_1790995302488";
const ACCOUNT_A = "bcdf0cd1-7755-41e1-9027-bc84df7787a4"; // debited in both EF-cover entries
const ACCOUNT_B = "c2d4c600-caa7-488d-82a9-29df78c25154"; // credited in both
const TX_1 = "424bdb61-517f-4c5d-8ab1-3f4f7b0d85f4"; // the 60 one
const TX_2 = "ee005cc4-a87b-4ffa-be7c-71b4c1378264"; // the 600 one

async function main() {
  console.log("=== 1. The group itself ===");
  const { data: group } = await supabase.from("groups").select("*").eq("name", GROUP_NAME).maybeSingle();
  console.log(JSON.stringify(group, null, 2));
  if (!group) { console.log("GROUP NOT FOUND BY NAME -- aborting"); return; }

  console.log("\n=== 2. The two accounts (which is pool, which is EF?) ===");
  const { data: accounts } = await supabase.from("accounts").select("*").in("id", [ACCOUNT_A, ACCOUNT_B]);
  for (const a of accounts ?? []) console.log(JSON.stringify(a, null, 2));

  console.log("\n=== 3. group_cycles rows for this group ===");
  const { data: cycles } = await supabase.from("group_cycles").select("*").eq("group_id", group.id).order("cycle_number");
  for (const c of cycles ?? []) console.log(JSON.stringify(c, null, 2));

  console.log("\n=== 4. group_cycle_contributions rows for this group ===");
  const { data: contribs } = await supabase.from("group_cycle_contributions").select("*").eq("group_id", group.id).order("cycle_number");
  for (const c of contribs ?? []) console.log(JSON.stringify(c, null, 2));

  console.log("\n=== 5. group_emergency_fund_debts rows for this group ===");
  const { data: debts } = await supabase.from("group_emergency_fund_debts").select("*").eq("group_id", group.id);
  for (const d of debts ?? []) console.log(JSON.stringify(d, null, 2));

  console.log("\n=== 6. group_members for this group ===");
  const { data: members } = await supabase.from("group_members").select("*").eq("group_id", group.id);
  for (const m of members ?? []) console.log(JSON.stringify(m, null, 2));

  console.log("\n=== 7. Both transactions' full rows ===");
  const { data: txs } = await supabase.from("transactions").select("*").in("id", [TX_1, TX_2]);
  for (const t of txs ?? []) console.log(JSON.stringify(t, null, 2));

  console.log("\n=== 8. Any payout transaction ever created for this group ===");
  const { data: payouts } = await supabase.from("transactions").select("*").eq("transaction_type", "payout").contains("metadata", { group_id: group.id });
  console.log(`Found ${payouts?.length ?? 0} payout transactions referencing this group's id in metadata.`);
  for (const p of payouts ?? []) console.log(JSON.stringify(p, null, 2));
}

main().catch(err => { console.error("Script crashed:", err); process.exitCode = 1; });
