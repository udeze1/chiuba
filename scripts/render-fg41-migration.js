#!/usr/bin/env node
// Reproduces the EXACT SQL that was executed on Chiuba-dev (project pjvspgmciblnmmulkena) on 13 December 2026 for
// migration 20261210100000_new_device_cap_trailing_window, from the committed file (which keeps two guard placeholders by design).
//   node scripts/render-fg41-migration.js [--out <file>] [--function-fp <md5> --trigger-fp <md5>]
// With no fingerprint arguments it uses the two values that were read from the live database that day and that equal the historical
// reference values written in the migration's own comment. For ANOTHER environment, pass that environment's own fingerprints, read with the
// same expressions the guard uses (the guard is the point: it refuses if the live objects differ from the fingerprints). Only the two
// placeholders are replaced; every other byte is unchanged. When the defaults are used the output must hash to the recorded value.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; };
const FN = arg("--function-fp") || "1fbe4e67586356d254a26a46ef8f8535", TRG = arg("--trigger-fp") || "967160ff9552d34a7374f8f886f1d690";
const EXECUTED_SHA256_LF = "e7074618957a6729e8d3871bba1e23f9f8041aad83517e6f9e6e1d8ea820527f";
if (!/^[0-9a-f]{32}$/.test(FN) || !/^[0-9a-f]{32}$/.test(TRG)) { console.error("fingerprints must be 32 hex characters"); process.exit(2); }
const src = path.join(__dirname, "..", "supabase", "proposed", "20261210100000_new_device_cap_trailing_window.sql");
const a = "'@@FG41_FUNCTION_FINGERPRINT@@'", b = "'@@FG41_TRIGGER_FINGERPRINT@@'";
let s = fs.readFileSync(src, "utf8");
if (s.split(a).length !== 2 || s.split(b).length !== 2) { console.error("expected exactly one of each placeholder in the committed file"); process.exit(3); }
s = s.replace(a, `'${FN}'`).replace(b, `'${TRG}'`);
const sha = crypto.createHash("sha256").update(s.replace(/\r\n/g, "\n")).digest("hex");
const defaults = !arg("--function-fp") && !arg("--trigger-fp");
if (defaults && sha !== EXECUTED_SHA256_LF) { console.error(`rendered hash ${sha} differs from the executed record ${EXECUTED_SHA256_LF}`); process.exit(4); }
const out = arg("--out"); if (out) fs.writeFileSync(out, s); else process.stdout.write(s);
console.error(`rendered SHA-256 (LF form): ${sha}${defaults ? " (matches the executed record)" : " (custom fingerprints: NOT the executed file)"}`);
