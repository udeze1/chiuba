// READ-ONLY interim daily review of Chiuba-dev. NOT to be run without the founder's authority.
//   npx tsx scripts/daily_review.ts --i-am-authorised-to-read --token-file <file holding a database_read-only token> --out <new file in a private folder>
// It does not load backend/.env or the service key, and it never falls back to the Supabase CLI's token. It calls one address once. It sends no message and calls no provider.
import fs from "node:fs";
import path from "node:path";
import { buildInterimReview } from "../src/lib/interimReview";
import { REVIEW_SQL, rowsFromResponse } from "../src/lib/dailyReviewReadOnly";

const CHIUBA_DEV = "pjvspgmciblnmmulkena";
const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  if (!process.argv.includes("--i-am-authorised-to-read")) throw new Error("Refused: pass --i-am-authorised-to-read only with the founder's authority to read this database.");
  const tokenFile = arg("--token-file"), out = arg("--out");
  if (!tokenFile || !out) throw new Error("--token-file and --out are both required.");
  const target = path.resolve(out);
  if (target.startsWith(path.resolve(__dirname, "../..")) || /onedrive/i.test(target)) throw new Error("The output must be outside the repository and outside OneDrive.");
  const token = fs.readFileSync(tokenFile, "utf8").trim();
  if (!token.startsWith("sbp_fc")) throw new Error("Refused: only a scoped token (sbp_fc...) is accepted, never a full-access one.");
  const res = await fetch(`https://api.supabase.com/v1/projects/${CHIUBA_DEV}/database/query/read-only`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: REVIEW_SQL }), signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`the read-only endpoint answered HTTP ${res.status}`);
  const report = buildInterimReview(rowsFromResponse(await res.json()));
  fs.writeFileSync(target, report.text, { flag: "wx" });                 // never overwrites an earlier day's evidence
  console.log(`Written. Exceptions to investigate: ${report.exceptions}`);
}
main().catch(err => { console.error("REVIEW NOT COMPLETED:", (err as Error).message); process.exitCode = 1; });
