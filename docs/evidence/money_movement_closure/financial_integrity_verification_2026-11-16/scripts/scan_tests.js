const fs = require("fs"), path = require("path");
const root = process.argv[2];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const out = [];
for (const f of walk(root).filter((x) => /\.ts$/.test(x))) {
  const s = fs.readFileSync(f, "utf8"); const hits = new Set();
  for (const t of ["accounts", "ledger_entries", "audit_logs"]) {
    const re = new RegExp("from\\(['\"]" + t + "['\"]\\)([\\s\\S]{0,160}?)\\.(insert|update|delete|upsert)\\(", "g"); let m;
    while ((m = re.exec(s))) { if (m[1].includes(";")) continue; hits.add(t + "." + m[2]); }
    const sql = new RegExp("(insert\\s+into|update|delete\\s+from|truncate)\\s+(table\\s+)?(public\\.)?" + t + "\\b", "gi");
    while ((m = sql.exec(s))) hits.add(t + ".sql:" + m[1].toLowerCase().replace(/\s+/g, " "));
  }
  if (hits.size) out.push([path.relative(root, f).replace(/\\/g, "/"), [...hits].join(", ")]);
}
out.sort((a, b) => a[0].localeCompare(b[0]));
for (const [f, h] of out) console.log(f.padEnd(68), h);
console.log("\nTOTAL files:", out.length);
