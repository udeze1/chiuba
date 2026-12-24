// Compares two gate_state outputs (plain JSON from psql -At, or raw `supabase db query -o json` output). Usage: node cmp_state.js <a> <b> [section,section,...]
const fs = require("fs");
const load = (p) => { const r = fs.readFileSync(p, "utf8"); const i = r.indexOf("{"); const j = JSON.parse(r.slice(i)); return j.rows ? (j.rows[0].state ?? j.rows[0]) : j; };
const a = load(process.argv[2]), b = load(process.argv[3]);
const only = process.argv[4] ? process.argv[4].split(",") : null;
const s = (v) => String(JSON.stringify(v)).slice(0, 100);
const cmp = (x, y, p = "") => { const d = [];
  if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) { if (JSON.stringify(x) !== JSON.stringify(y)) d.push(`${p}: A=${s(x)} | B=${s(y)}`); return d; }
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) d.push(...cmp(x[k], y[k], `${p}/${k}`)); return d; };
const diffs = []; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { if (only && !only.includes(k)) continue; diffs.push(...cmp(a[k], b[k], k)); }
console.log(`sections compared: ${only ? only.join(", ") : "all"} | differences: ${diffs.length}`); diffs.slice(0, 40).forEach((d) => console.log("  " + d));
process.exit(diffs.length ? 1 : 0);
