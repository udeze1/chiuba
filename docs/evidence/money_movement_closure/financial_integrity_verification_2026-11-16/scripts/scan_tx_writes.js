const fs = require("fs"), path = require("path");
const root = process.argv[2];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const table = process.argv[3] || "transactions";
const rows = [];
for (const f of walk(root).filter((x) => x.endsWith(".ts"))) {
  const s = fs.readFileSync(f, "utf8");
  const re = new RegExp("from\\([\"']" + table + "[\"']\\)([\\s\\S]{0,260}?)\\.(insert|update|delete|upsert)\\(([^)]{0,220})\\)", "g"); let m;
  while ((m = re.exec(s))) { if (m[1].includes(";")) continue; rows.push({ file: path.relative(root, f).replace(/\\/g, "/"), line: s.slice(0, m.index).split("\n").length, verb: m[2], arg: m[3].replace(/\s+/g, " ").slice(0, 120) }); }
}
const by = {}; for (const r of rows) (by[r.file] = by[r.file] || []).push(r);
for (const f of Object.keys(by).sort()) { console.log(f); for (const r of by[f]) console.log("   L" + r.line, r.verb, r.arg); }
console.log("\nTOTAL write call sites:", rows.length, "| by verb:", JSON.stringify(rows.reduce((a, r) => ((a[r.verb] = (a[r.verb] || 0) + 1), a), {})));
