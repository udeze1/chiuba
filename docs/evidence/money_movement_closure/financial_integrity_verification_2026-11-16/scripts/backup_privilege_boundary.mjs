// READ-ONLY pre-change backup of the Chiuba-dev financial tables protected by migration 20261116120000_financial_integrity_privilege_boundary.sql.
// GET/HEAD only: no write, no RPC. The key is read from backend/.env and never printed or written. Output: one JSON file per table + manifest.json
// (row counts checked against the server's own count, SHA-256 of each file, balance total, ledger totals). Aborts unless the project is Chiuba-dev.
import fs from "node:fs";
import crypto from "node:crypto";
const env = Object.fromEntries(fs.readFileSync("C:/Users/DELL/chiuba/backend/.env", "utf8").split(/\r?\n/).filter(l => /^[A-Z_]+=/.test(l)).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
const url = env.SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!/^https:\/\/pjvspgmciblnmmulkena\.supabase\.co\/?$/.test(url)) { console.log("ABORT: not Chiuba-dev (pjvspgmciblnmmulkena)"); process.exit(2); }
const H = { apikey: key, Authorization: "Bearer " + key };
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = `C:/Users/DELL/chiuba-tools/backups/privilege_boundary_${stamp}`; fs.mkdirSync(dir, { recursive: true });
const tables = [["accounts", "id"], ["ledger_entries", "id"], ["transactions", "id"], ["audit_logs", "id"]];
const manifest = { created: new Date().toISOString(), source: "Chiuba-dev pjvspgmciblnmmulkena (read-only GET)", purpose: "pre-change backup for migration 20261116120000 (privileges and triggers only; no data is changed by it)", tables: {} };
for (const [t, order] of tables) {
  const countHead = async () => Number(((await fetch(`${url}/rest/v1/${t}?select=${order}`, { method: "HEAD", headers: { ...H, Prefer: "count=exact" } })).headers.get("content-range") || "").split("/")[1]);
  const before = await countHead();
  const out = fs.openSync(`${dir}/${t}.json`, "w"); const hash = crypto.createHash("sha256"); let rows = 0, first = true, bytes = 0;
  const w = (s) => { fs.writeSync(out, s); hash.update(s); bytes += Buffer.byteLength(s); };
  w("[");
  let balanceTotal = 0, creditTotal = 0, debitTotal = 0;
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${url}/rest/v1/${t}?select=*&order=${order}.asc`, { headers: { ...H, Range: `${from}-${from + 999}`, "Range-Unit": "items" } });
    if (!r.ok) throw new Error(`${t}: http ${r.status}`);
    const chunk = await r.json();
    for (const row of chunk) { w((first ? "" : ",\n") + JSON.stringify(row)); first = false; rows++;
      if (t === "accounts") balanceTotal += Number(row.balance);
      if (t === "ledger_entries") { if (row.entry_type === "credit") creditTotal += Number(row.amount); else debitTotal += Number(row.amount); } }
    if (chunk.length < 1000) break;
  }
  w("]"); fs.closeSync(out);
  const after = await countHead();
  manifest.tables[t] = { rows, serverCountBefore: before, serverCountAfter: after, sha256: hash.digest("hex"), bytes, ...(t === "accounts" ? { balanceTotal } : {}), ...(t === "ledger_entries" ? { creditTotal, debitTotal, net: creditTotal - debitTotal } : {}) };
  console.log(t.padEnd(16), "rows", rows, "| server before/after", before, "/", after, "| bytes", bytes);
  if (rows !== before || before !== after) { manifest.tables[t].CONSISTENT = false; console.log("  WARNING: count changed while exporting (live data moved); re-run for a strictly consistent snapshot"); } else manifest.tables[t].CONSISTENT = true;
}
fs.writeFileSync(`${dir}/manifest.json`, JSON.stringify(manifest, null, 1));
console.log("DIR", dir);
