// Verifies a privilege_boundary backup directory: (1) every file's SHA-256 equals the manifest, (2) row counts equal the manifest, (3) content hashes computed here from the files, using the SAME formula as the database fingerprint query,
// equal the hashes Chiuba-dev's own database returned (passed as a JSON file produced by `supabase db query --linked`). Read-only; no network.
import fs from "node:fs";
import crypto from "node:crypto";
const [dir, fpFile] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(`${dir}/manifest.json`, "utf8"));
const raw = fs.readFileSync(fpFile, "utf8"); const db = JSON.parse(raw.slice(raw.indexOf("{"))).rows[0].fingerprint;
let ok = true; const check = (name, good, detail) => { ok = ok && good; console.log(`${good ? "PASS" : "FAIL"}  ${name}  [${detail}]`); };
const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");
const load = (t) => JSON.parse(fs.readFileSync(`${dir}/${t}.json`, "utf8"));
for (const t of Object.keys(manifest.tables)) {
  const text = fs.readFileSync(`${dir}/${t}.json`); const sha = crypto.createHash("sha256").update(text).digest("hex");
  check(`${t}: file SHA-256 equals the manifest`, sha === manifest.tables[t].sha256, sha.slice(0, 16) + "…");
  check(`${t}: row count equals the manifest and the server`, load(t).length === manifest.tables[t].rows && manifest.tables[t].rows === manifest.tables[t].serverCountBefore, `${manifest.tables[t].rows}`);
}
const cmpId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const acc = load("accounts").sort(cmpId); check("accounts: content hash equals the database's own", md5(acc.map((a) => `${a.id}:${a.balance}:${a.account_status}`).join("|")) === db.accounts.md5, `rows ${acc.length} vs db ${db.accounts.rows}`);
check("accounts: balance total equals the database's", acc.reduce((n, a) => n + Number(a.balance), 0) === Number(db.accounts.sum_balance), String(db.accounts.sum_balance));
const led = load("ledger_entries").sort(cmpId); check("ledger_entries: content hash equals the database's own", md5(led.map((e) => `${e.id}:${e.account_id}:${e.entry_type}:${e.amount}:${e.balance_after}:${e.entry_hash ?? ""}`).join("|")) === db.ledger_entries.md5, `rows ${led.length} vs db ${db.ledger_entries.rows}`);
const tx = load("transactions").sort(cmpId); check("transactions: content hash equals the database's own", md5(tx.map((t) => `${t.id}:${t.status}:${t.total_amount}`).join("|")) === db.transactions.md5, `rows ${tx.length} vs db ${db.transactions.rows}`);
check("audit_logs: row count equals the database's", load("audit_logs").length === Number(db.audit_logs.rows), `${db.audit_logs.rows}`);
console.log(`\ndatabase fingerprint taken at ${db.taken_at}; backup created ${manifest.created}`);
console.log(ok ? "BACKUP VERIFIED" : "BACKUP NOT VERIFIED");
process.exit(ok ? 0 : 1);
