import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { supabase } from "../src/lib/supabase";
(async () => {
  const { data } = await supabase.from("reconciliation_runs").select("id,status,run_type,started_at,completed_at").order("started_at", { ascending: false }).limit(3);
  console.log(JSON.stringify(data, null, 2));
  process.exit(0);
})();
