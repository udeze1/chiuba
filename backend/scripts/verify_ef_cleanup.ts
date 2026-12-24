import "../tests/guard/assertScriptTarget";
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { supabase } from "../src/lib/supabase";

async function main() {
  const { count: groupCount } = await supabase
    .from("groups").select("id", { count: "exact", head: true }).ilike("name", "ZZ_TEST_EFD_BATCH_GROUP_%");
  const { count: debtCount } = await supabase
    .from("group_emergency_fund_debts").select("id", { count: "exact", head: true });
  console.log("leftover ZZ_TEST_EFD_BATCH_GROUP groups:", groupCount);
  console.log("total group_emergency_fund_debts rows remaining platform-wide:", debtCount);
  process.exit(0);
}
main().catch(err => { console.error(err); process.exit(1); });
