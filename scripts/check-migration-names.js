#!/usr/bin/env node
// Every NEW migration must be named YYYYMMDDHHMMSS_lower_snake_name.sql. The Supabase CLI silently ignores any other form
// (letter suffixes such as 20260930b_..., date-only versions), so it cannot list, repair or apply them. Files that predate the rule
// are frozen in scripts/migration-name-legacy.json. Also refuses two files sharing one version.
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "supabase", "migrations");
const legacy = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "migration-name-legacy.json"), "utf8")).files);
const files = fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort();
const problems = [];
const versions = new Map();
for (const f of files) {
  const ok = /^\d{14}_[a-z0-9_]+\.sql$/.test(f);
  if (!ok && !legacy.has(f)) problems.push(`${f}: name must be YYYYMMDDHHMMSS_lower_snake_name.sql (the Supabase CLI ignores other forms)`);
  if (ok && legacy.has(f)) problems.push(`${f}: is in the legacy list but already follows the rule; remove it from scripts/migration-name-legacy.json`);
  const v = f.split("_")[0];
  if (versions.has(v)) problems.push(`${f}: version ${v} is also used by ${versions.get(v)}`);
  versions.set(v, f);
}
for (const f of legacy) if (!files.includes(f)) problems.push(`${f}: listed as legacy but the file no longer exists (do not rename or delete recorded migrations)`);
if (problems.length) { console.error("Migration naming check FAILED:\n  " + problems.join("\n  ")); process.exit(1); }
console.log(`Migration naming OK: ${files.length} files (${legacy.size} legacy grandfathered, ${files.length - legacy.size} follow the timestamp rule).`);
