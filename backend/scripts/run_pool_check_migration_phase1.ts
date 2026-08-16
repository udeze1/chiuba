import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { runReconciliation } from "../src/lib/reconciliation";

runReconciliation("group_pool")
  .then((s) => { console.log(JSON.stringify(s, null, 2)); process.exit(0); })
  .catch((e) => { console.error(e); process.exit(1); });
