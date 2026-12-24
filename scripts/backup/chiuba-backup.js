#!/usr/bin/env node
// Free-plan backup of the Chiuba Supabase project: database (public schema) + Storage files, encrypted with GnuPG. LOCAL ONLY: it never
// uploads anything. It is READ-ONLY against the project (pg_dump, row counts, Storage downloads); it writes only NEW files under the
// backup folder and never overwrites or deletes an existing backup.
//
//   node scripts/backup/chiuba-backup.js check                          prerequisites; connects to nothing; writes nothing
//   node scripts/backup/chiuba-backup.js selftest                       offline tests on disposable files; connects to nothing
//   node scripts/backup/chiuba-backup.js run --project-ref <ref> [--no-storage]
//   node scripts/backup/chiuba-backup.js probe-auth-api --project-ref <ref>   access test only: table names and counts, no records, writes nothing
//   node scripts/backup/chiuba-backup.js run-auth-api --project-ref <ref>  Auth users via the Management API (token, no database password)
//
// Secrets: the passphrase is typed into GnuPG's own dialog and never passes through this script, a file, an argument or the
// environment. The database credential is the short-lived one the Supabase CLI issues for `db dump --linked`; it lives in memory, is
// handed to pg_dump through its environment only, and is scrubbed from any message. The service-role key is read from backend/.env into a
// local variable (never into process.env) and used only in-process. Every child process gets an explicitly built, minimal environment.
//
// NOT covered (docs/BACKUP_AND_RECOVERY_RUNBOOK.md section 6): the `auth` schema (users, passwords), the `storage` schema's policies,
// roles, extensions, project settings and secrets.

"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const HOME = os.homedir();
const BACKUP_ROOT = path.resolve(process.env.CHIUBA_BACKUP_DIR || path.join(HOME, "chiuba-backups"));
const PG_BIN = process.env.CHIUBA_PG_BIN || path.join(HOME, "chiuba-tools", "pgsql", "bin");   // PostgreSQL 17 client: pg_dump, pg_restore
const REPO = path.resolve(__dirname, "..", "..");
const PG_DUMP_TIMEOUT_MS = 30 * 60 * 1000;
const exe = (n) => path.join(PG_BIN, process.platform === "win32" ? n + ".exe" : n);

class BackupError extends Error {}
const fail = (m) => { throw new BackupError(m); };
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const has = (n) => process.argv.includes(n);

// ---------------------------------------------------------------------------------------------------------------- helpers

function sha256File(f) {                                  // streamed: a large dump never has to fit in memory
  const h = crypto.createHash("sha256"); const fd = fs.openSync(f, "r"); const buf = Buffer.allocUnsafe(1 << 20);
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return h.digest("hex");
}

function validateRef(ref) {
  if (!/^[a-z]{20}$/.test(ref || "")) fail("--project-ref must be the 20-letter project reference");
  return ref;
}

const ENV_ALLOW = ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "COMSPEC", "TEMP", "TMP", "USERNAME", "USERDOMAIN", "COMPUTERNAME",
  "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "ALLUSERSPROFILE", "GNUPGHOME", "LANG", "TERM"];
/** Explicit environment for a child process: a short allow-list from the parent plus whatever the caller names. Nothing else is inherited. */
function minimalEnv(extra = {}) {
  const env = {};
  for (const k of ENV_ALLOW) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, ...extra };
}

/** Parses the `export PGxxx=...` lines of `supabase db dump --linked --dry-run`. Never echoes a value in an error. */
function parseCredentialOutput(text, ref) {
  const found = {};
  for (const m of String(text).matchAll(/^\s*export\s+(PG[A-Z]+)=(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S*))\s*$/gm)) {
    found[m[1]] = m[2] !== undefined ? m[2].replace(/\\(.)/g, "$1") : m[3] !== undefined ? m[3] : m[4];
  }
  for (const k of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD"]) if (!found[k]) fail(`the CLI output did not contain ${k} (values are never shown)`);
  const out = { PGHOST: found.PGHOST, PGPORT: found.PGPORT, PGUSER: found.PGUSER, PGPASSWORD: found.PGPASSWORD, PGDATABASE: found.PGDATABASE || "postgres" };
  if (!/^[A-Za-z0-9.-]+$/.test(out.PGHOST)) fail("the database host in the CLI output has an unexpected form");
  if (!/^\d{2,5}$/.test(out.PGPORT)) fail("the database port in the CLI output has an unexpected form");
  if (!/^[A-Za-z0-9_]+$/.test(out.PGDATABASE)) fail("the database name in the CLI output has an unexpected form");
  if (!/^[A-Za-z0-9_.]+$/.test(out.PGUSER) || !out.PGUSER.endsWith("." + ref)) fail("the temporary database user does not belong to the project named by --project-ref; refusing to dump");
  return out;
}

const scrub = (text, secrets) => { let t = String(text || ""); for (const s of secrets) if (s) t = t.split(s).join("[hidden]"); return t; };

// pg_restore --list output -> object counts by type and the list of tables that carry data.
const TOC_TYPES = ["MATERIALIZED VIEW", "SEQUENCE OWNED BY", "FK CONSTRAINT", "ROW SECURITY", "DEFAULT ACL", "SEQUENCE SET", "TABLE DATA", "CONSTRAINT", "EXTENSION", "PUBLICATION", "FUNCTION", "SEQUENCE", "TRIGGER", "SCHEMA", "COMMENT", "POLICY", "INDEX", "TABLE", "TYPE", "VIEW", "CHECK", "ACL"];
function summariseToc(text) {
  const counts = {}; const tables = [];
  const re = new RegExp(`^\\d+; \\d+ \\d+ (${TOC_TYPES.join("|")})( |$)(.*)$`);
  for (const line of String(text).split(/\r?\n/)) {
    const m = re.exec(line); if (!m) continue;
    counts[m[1]] = (counts[m[1]] || 0) + 1;
    if (m[1] === "TABLE DATA") {                               // "<schema> <name> <owner>": the name is everything between the schema and the owner
      const rest = m[3].trim(); const cut = rest.lastIndexOf(" ");
      if (rest.startsWith("public ") && cut > 7) tables.push(rest.slice(7, cut).replace(/^"|"$/g, ""));
    }
  }
  return { counts, tables };
}

// Structure of the 2026-10-26 restore-tested dump; used when there is no earlier manifest to compare with.
const BASELINE = { "TABLE DATA": 148, TABLE: 148, "ROW SECURITY": 148, POLICY: 363, FUNCTION: 49, TRIGGER: 12, INDEX: 279, CONSTRAINT: 209, "FK CONSTRAINT": 145, TYPE: 61, ACL: 198 };
/** Hard errors: a dump that cannot be a complete copy. Warnings: legitimate-looking change since the reference, to be read by a person. */
function compareStructure(counts, reference) {
  const errors = [], warnings = [];
  const n = (k) => counts[k] || 0;
  if (n("TABLE") === 0) errors.push("the dump contains no tables");
  if (n("TABLE DATA") !== n("TABLE")) errors.push(`${n("TABLE")} tables but ${n("TABLE DATA")} data entries: some table's data is missing`);
  if (n("TABLE") < 0.9 * (reference.TABLE || 0)) errors.push(`only ${n("TABLE")} tables against ${reference.TABLE} in the reference (more than 10% fewer)`);
  for (const k of ["POLICY", "FUNCTION", "INDEX", "CONSTRAINT"]) if ((reference[k] || 0) > 0 && n(k) === 0) errors.push(`no ${k} entries at all (the reference had ${reference[k]})`);
  if (n("ROW SECURITY") !== n("TABLE")) warnings.push(`row security is enabled on ${n("ROW SECURITY")} of ${n("TABLE")} tables`);
  for (const k of Object.keys(reference)) if (n(k) !== reference[k]) warnings.push(`${k}: ${n(k)} (reference ${reference[k]})`);
  return { errors, warnings };
}
function loadPreviousStructure(encDir) {
  let best = null;
  try {
    for (const f of fs.readdirSync(encDir).filter((x) => /^MANIFEST-\d{4}-\d{2}-\d{2}\.txt$/.test(x)).sort()) {
      const m = /^STRUCTURE (\{.*\})$/m.exec(fs.readFileSync(path.join(encDir, f), "utf8"));
      if (m) best = { file: f, counts: JSON.parse(m[1]) };
    }
  } catch { /* none yet */ }
  return best;
}

/** Every file below `dir` with its size and SHA-256 (paths relative, forward slashes). */
function buildInventory(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push({ path: path.relative(dir, p).split(path.sep).join("/"), size: fs.statSync(p).size, sha256: sha256File(p) });
    }
  })(dir);
  return out;
}

/** tar with a working directory and RELATIVE paths: Git's GNU tar reads "C:\..." as host:path and fails. Verifies the file count. */
function packDirectory(cwd, dirName, tarName, expectedFiles) {
  const env = minimalEnv();
  let r = spawnSync("tar", ["-czf", tarName, "-C", dirName, "."], { cwd, env, encoding: "utf8" });
  if (r.status !== 0) fail(`tar could not pack ${dirName}: ${(r.stderr || "").trim().slice(0, 300)}`);
  r = spawnSync("tar", ["-tzf", tarName], { cwd, env, encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status !== 0) fail("tar could not list the archive it just wrote");
  const files = r.stdout.split(/\r?\n/).filter((l) => l && !l.endsWith("/")).length;
  if (files !== expectedFiles) fail(`the archive holds ${files} files but ${expectedFiles} were exported`);
}

function gpgBase(testPassphrase) {
  return testPassphrase ? ["--batch", "--pinentry-mode", "loopback", "--passphrase-fd", "0"] : [];   // test-only; the real run is interactive
}
function gpgRun(args, testPassphrase) {
  const r = spawnSync("gpg", [...gpgBase(testPassphrase), "--no-symkey-cache", ...args], testPassphrase
    ? { env: minimalEnv(), input: testPassphrase + "\n", encoding: "utf8" } : { env: minimalEnv(), stdio: "inherit" });
  return r.status === 0;
}
function gpgEncrypt(src, dest, testPassphrase) {
  if (fs.existsSync(dest)) fail(`${path.basename(dest)} already exists; refusing to overwrite`);
  if (!gpgRun(["--symmetric", "--cipher-algo", "AES256", "--s2k-mode", "3", "--s2k-digest-algo", "SHA512", "--s2k-count", "65011712", "--compress-algo", "none", "-o", dest, src], testPassphrase) || !fs.existsSync(dest)) {
    fail(`encryption of ${path.basename(src)} failed`);
  }
}
function gpgDecrypt(src, dest, testPassphrase) {
  if (!gpgRun(["--decrypt", "-o", dest, src], testPassphrase) || !fs.existsSync(dest)) fail(`${path.basename(src)} could not be decrypted`);
}

// -------------------------------------------------------------------------------------------------------- prerequisites

function prerequisites() {
  const rows = []; const t = (label, ok, hint) => rows.push({ label, ok, hint });
  t("pg_dump 17.x", fs.existsSync(exe("pg_dump")) && /17\./.test(spawnSync(exe("pg_dump"), ["--version"], { encoding: "utf8" }).stdout || ""), `PostgreSQL 17 client in ${PG_BIN} (set CHIUBA_PG_BIN)`);
  t("pg_restore 17.x", fs.existsSync(exe("pg_restore")), "same folder as pg_dump");
  t("gpg", spawnSync("gpg", ["--version"], { encoding: "utf8" }).status === 0, "GnuPG (Git for Windows ships it)");
  t("tar", spawnSync("tar", ["--version"], { encoding: "utf8" }).status === 0, "tar on PATH");
  t("supabase CLI", spawnSync("supabase", ["--version"], { encoding: "utf8", shell: process.platform === "win32" }).status === 0, "Supabase CLI, logged in and linked");
  const rel = path.relative(REPO, BACKUP_ROOT);   // not startsWith(): ...\chiuba-backups is NOT inside ...\chiuba
  t("backup folder is outside the repository", rel.startsWith("..") || path.isAbsolute(rel), `choose a folder outside ${REPO}`);
  t("backup folder exists", fs.existsSync(BACKUP_ROOT), `create ${BACKUP_ROOT}`);
  const free = (() => { try { const s = fs.statfsSync(BACKUP_ROOT); return s.bavail * s.bsize; } catch { return 0; } })();
  t("at least 1 GB free in the backup folder", free > 1e9, `free: ${(free / 1e9).toFixed(1)} GB`);
  t("backend/.env present (row counts and Storage)", fs.existsSync(path.join(REPO, "backend", ".env")), "needed for the row counts and the Storage export");
  return rows;
}
function check() {
  const rows = prerequisites();
  for (const r of rows) console.log(`${r.ok ? "OK     " : "MISSING"}  ${r.label}${r.ok ? "" : "  ->  " + r.hint}`);
  const pin = ["pinentry-w32", "pinentry"].some((c) => !spawnSync(c, ["--version"], { encoding: "utf8" }).error);
  console.log(`\nadmin phase (run-admin / run-config):  psql ${fs.existsSync(exe("psql")) ? "OK" : "MISSING"}   password dialog (pinentry) ${pin || process.env.CHIUBA_PINENTRY ? "OK" : "MISSING"}`);
  console.log(`backup folder: ${BACKUP_ROOT}`);
  process.exit(rows.every((r) => r.ok) ? 0 : 1);
}

// ------------------------------------------------------------------------------------------------- database credentials

function temporaryDbEnv(ref) {
  const r = spawnSync("supabase", ["db", "dump", "--linked", "--dry-run"], { env: minimalEnv(), encoding: "utf8", shell: process.platform === "win32", maxBuffer: 1 << 24 });
  if (r.status !== 0) fail("`supabase db dump --linked --dry-run` failed; is the CLI logged in and linked? (its output is withheld because it can contain credentials)");
  return parseCredentialOutput(r.stdout, ref);
}

function readServiceConfig(ref) {
  const f = path.join(REPO, "backend", ".env");
  const vars = require(path.join(REPO, "backend", "node_modules", "dotenv")).parse(fs.readFileSync(f));   // parsed into a local object, never process.env
  if (!vars.SUPABASE_URL || !vars.SUPABASE_SERVICE_ROLE_KEY) fail("backend/.env lacks SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  let host; try { host = new URL(vars.SUPABASE_URL).hostname; } catch { fail("SUPABASE_URL in backend/.env is not a URL"); }
  if (host.split(".")[0] !== ref) fail("SUPABASE_URL in backend/.env points at a different project than --project-ref; refusing to continue");
  return { url: vars.SUPABASE_URL, key: vars.SUPABASE_SERVICE_ROLE_KEY };
}
function makeClient(cfg) {
  const { createClient } = require(path.join(REPO, "backend", "node_modules", "@supabase", "supabase-js"));
  return createClient(cfg.url, cfg.key, { auth: { persistSession: false } });
}

async function countRows(sb, tables) {
  const counts = {}; const failed = [];
  for (const t of tables) {
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      const { count, error } = await sb.from(t).select("*", { count: "exact", head: true });
      if (!error && count !== null) { counts[t] = count; ok = true; } else await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
    if (!ok) failed.push(t);
  }
  if (failed.length) fail(`row counts failed for ${failed.length} table(s): ${failed.slice(0, 10).join(", ")}`);
  return counts;
}

async function exportStorage(sb, outDir) {
  const { data: buckets, error } = await sb.storage.listBuckets();
  if (error) fail("could not list Storage buckets: " + error.message);
  fs.mkdirSync(path.join(outDir, "objects"));
  const inventory = [];
  for (const b of buckets) {
    const stack = [""];
    while (stack.length) {
      const prefix = stack.pop(); let offset = 0;
      for (;;) {
        const { data, error: e } = await sb.storage.from(b.id).list(prefix, { limit: 1000, offset });
        if (e || !data) fail(`could not list bucket ${b.name}: ${e ? e.message : "no data"}`);
        for (const o of data) {
          const rel = prefix ? `${prefix}/${o.name}` : o.name;
          if (o.id === null) { stack.push(rel); continue; }                       // a folder; anything with an id is a FILE, whatever its metadata says
          if (rel.split("/").some((s) => s === ".." || s === "") || path.isAbsolute(rel)) fail(`a Storage path in ${b.name} has an unsafe form; stopping`);
          const dl = await sb.storage.from(b.id).download(rel);
          if (dl.error) fail(`could not download a file in ${b.name}: ${dl.error.message}`);
          const buf = Buffer.from(await dl.data.arrayBuffer());
          const declared = o.metadata && o.metadata.size !== undefined ? Number(o.metadata.size) : null;
          if (declared !== null && declared !== buf.length) fail(`a file in ${b.name} downloaded as ${buf.length} bytes but is recorded as ${declared}`);
          const target = path.join(outDir, "objects", b.id, ...rel.split("/"));
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, buf, { flag: "wx" });
        }
        if (data.length < 1000) break; offset += 1000;
      }
    }
  }
  // Inventory taken from what is on DISK (what will be archived), not from what the API claimed.
  const files = buildInventory(path.join(outDir, "objects"));
  fs.writeFileSync(path.join(outDir, "buckets.json"), JSON.stringify(buckets.map((b) => ({ id: b.id, name: b.name, public: b.public, file_size_limit: b.file_size_limit, allowed_mime_types: b.allowed_mime_types })), null, 2), { flag: "wx" });
  fs.writeFileSync(path.join(outDir, "inventory.json"), JSON.stringify(files, null, 2), { flag: "wx" });
  return { buckets: buckets.length, files };
}

// ------------------------------------------------------------------------------------------------------------ failure report

const ctx = { work: null, encrypted: [] };
function reportFailure(message) {
  console.error("\nERROR: " + message);
  if (ctx.work && fs.existsSync(ctx.work)) {
    console.error(`\nStaged files are KEPT, nothing was deleted: ${ctx.work}`);
    try { for (const e of fs.readdirSync(ctx.work, { withFileTypes: true })) console.error(`  ${e.isDirectory() ? "[folder]" : (fs.statSync(path.join(ctx.work, e.name)).size + " bytes")}  ${e.name}`); } catch { /* listing is best effort */ }
    console.error("They hold UNENCRYPTED customer-shaped data. When you have finished diagnosing, remove the folder yourself:");
    console.error(`  PowerShell:  Remove-Item -Recurse -Force "${ctx.work}"`);
  }
  const left = ctx.encrypted.filter((f) => fs.existsSync(f));
  if (left.length) console.error(`\nEncrypted files from this run that were NOT fully verified (kept, do not rely on them):\n${left.map((f) => "  " + f).join("\n")}`);
}

// ------------------------------------------------------------------------------------------------------------------ run

async function run() {
  const ref = validateRef(arg("--project-ref"));
  const missing = prerequisites().filter((r) => !r.ok); if (missing.length) fail("prerequisites missing: " + missing.map((m) => m.label).join("; ") + " (run `check`)");
  const stamp = new Date().toISOString().slice(0, 10);
  const encDir = path.join(BACKUP_ROOT, "encrypted");
  const names = { db: `chiuba-${ref.slice(0, 8)}-public-${stamp}.dump`, st: `chiuba-${ref.slice(0, 8)}-storage-${stamp}.tar.gz` };
  const sealed = [names.db, ...(has("--no-storage") ? [] : [names.st])];
  fs.mkdirSync(encDir, { recursive: true });
  for (const n of [...sealed, `MANIFEST-${stamp}.txt`, `SHA256SUMS-${stamp}.txt`, `table-counts-${stamp}.txt`]) {
    if (fs.existsSync(path.join(encDir, n + (n.endsWith(".txt") ? "" : ".gpg")))) fail(`${n} already exists in the encrypted folder; refusing to overwrite (one backup per day)`);
  }

  const cfg = readServiceConfig(ref);                       // also proves backend/.env belongs to the named project
  const creds = temporaryDbEnv(ref);                        // the only step that talks to the CLI/Supabase before the dump
  const secrets = [creds.PGPASSWORD, cfg.key];

  ctx.work = path.join(BACKUP_ROOT, `work-${stamp}-${crypto.randomBytes(3).toString("hex")}`);
  fs.mkdirSync(ctx.work);

  // 1. Database (public schema), one connection, as the runbook describes. 30-minute limit.
  const dump = path.join(ctx.work, names.db);
  const d = spawnSync(exe("pg_dump"), ["-Fc", "-Z", "6", "--role", "postgres", "--schema=public", "--quote-all-identifiers", "-f", dump],
    { env: minimalEnv(creds), stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", timeout: PG_DUMP_TIMEOUT_MS });
  if (d.error && d.error.code === "ETIMEDOUT") fail("pg_dump did not finish within 30 minutes and was stopped; the partial file is kept (see below)");
  if (d.error) fail("pg_dump could not be started: " + scrub(d.error.message, secrets));
  if (d.status !== 0) fail(`pg_dump failed (exit ${d.status}): ${scrub(d.stderr, secrets).trim().slice(0, 600)}`);
  if (!fs.existsSync(dump) || fs.statSync(dump).size < 100_000) fail("pg_dump produced no usable file");

  // 2. Structure: read the dump back, require it to be internally complete, compare with the previous manifest (or the restore-tested baseline).
  const toc = spawnSync(exe("pg_restore"), ["--list", dump], { env: minimalEnv(), encoding: "utf8", maxBuffer: 1 << 28 });
  if (toc.status !== 0) fail("pg_restore cannot read the dump back");
  const { counts: structure, tables } = summariseToc(toc.stdout);
  const prev = loadPreviousStructure(encDir);
  const cmp = compareStructure(structure, prev ? prev.counts : BASELINE);
  if (cmp.errors.length) fail("the dump is not a complete copy: " + cmp.errors.join("; "));

  // 3. Row counts for every table in the dump (the baseline for a later restore comparison).
  const sb = makeClient(cfg);
  const rowCounts = await countRows(sb, tables);
  if (Object.keys(rowCounts).length !== (structure["TABLE DATA"] || 0)) fail("row counts do not cover every table in the dump");

  // 4. Storage (files, bucket settings, inventory), packed with relative paths.
  const items = [{ plain: dump, name: names.db, note: `public schema, ${tables.length} tables` }];
  let storageLine = "storage: skipped (--no-storage)"; let inventorySha = null;
  if (!has("--no-storage")) {
    const sdir = path.join(ctx.work, "storage"); fs.mkdirSync(sdir);
    const s = await exportStorage(sb, sdir);
    packDirectory(ctx.work, "storage", names.st, s.files.length + 2);       // + buckets.json + inventory.json
    items.push({ plain: path.join(ctx.work, names.st), name: names.st, note: `${s.buckets} buckets, ${s.files.length} files` });
    inventorySha = sha256File(path.join(sdir, "inventory.json"));
    storageLine = `storage: ${s.buckets} buckets, ${s.files.length} files, ${s.files.reduce((a, f) => a + f.size, 0)} bytes; inventory.json (path, size, sha256 per file) sha256 ${inventorySha}`;
  }

  // 5. Encrypt every artifact, then decrypt each to a temporary copy and compare bytes.
  for (const it of items) { const dest = path.join(encDir, it.name + ".gpg"); gpgEncrypt(it.plain, dest); ctx.encrypted.push(dest); }
  for (const it of items) {
    const back = path.join(ctx.work, "verify-" + it.name);
    gpgDecrypt(path.join(encDir, it.name + ".gpg"), back);
    if (sha256File(back) !== sha256File(it.plain)) fail(`${it.name}.gpg did not decrypt to identical bytes`);
    fs.rmSync(back);
  }

  // 6. Dated manifest, checksums and row counts, each created exclusively.
  const countsText = Object.keys(rowCounts).sort().map((t) => `${t}|${rowCounts[t]}`).join("\n") + "\n";
  fs.writeFileSync(path.join(encDir, `table-counts-${stamp}.txt`), countsText, { flag: "wx" });
  const version = (c, a) => (spawnSync(c, a, { env: minimalEnv(), encoding: "utf8" }).stdout || "").split(/\r?\n/)[0];
  const lines = [
    `Chiuba backup ${stamp}, project ${ref}. Free-plan procedure; created locally, not uploaded.`,
    "Method: GnuPG symmetric AES-256, salted iterated SHA-512 key derivation. The passphrase is not recorded here.",
    `Tools: ${version(exe("pg_dump"), ["--version"])} | ${version("gpg", ["--version"])} | node ${process.version}`,
    "",
    ...items.map((it) => `${it.name}.gpg  plaintext sha256 ${sha256File(it.plain)}  encrypted sha256 ${sha256File(path.join(encDir, it.name + ".gpg"))}  (${it.note}); decrypted copy matched byte for byte`),
    storageLine,
    `row counts: ${Object.keys(rowCounts).length} tables, ${Object.values(rowCounts).reduce((a, b) => a + b, 0)} rows in total; table-counts-${stamp}.txt sha256 ${crypto.createHash("sha256").update(countsText).digest("hex")}`,
    `STRUCTURE ${JSON.stringify(structure)}`,
    `structure compared with ${prev ? prev.file : "the 2026-10-26 restore-tested baseline"}: ${cmp.warnings.length ? "CHANGES TO READ: " + cmp.warnings.join("; ") : "identical"}`,
    "Not covered: auth users and passwords, storage access policies, roles, extensions, project settings, secrets.",
  ];
  fs.writeFileSync(path.join(encDir, `MANIFEST-${stamp}.txt`), lines.join("\n") + "\n", { flag: "wx" });
  fs.writeFileSync(path.join(encDir, `SHA256SUMS-${stamp}.txt`), items.map((it) => `${sha256File(path.join(encDir, it.name + ".gpg"))} *${it.name}.gpg\n`).join(""), { flag: "wx" });

  // 7. Remove ONLY the staging folder this run created, and only if it is exactly where it should be.
  if (path.dirname(ctx.work) === BACKUP_ROOT && path.basename(ctx.work).startsWith("work-")) fs.rmSync(ctx.work, { recursive: true });
  ctx.work = null; ctx.encrypted = [];
  console.log(`Done. Encrypted copies in ${encDir}: ${items.map((i) => i.name + ".gpg").join(", ")}\n${storageLine}\nStructure: ${cmp.warnings.length ? cmp.warnings.join("; ") : "unchanged"}\nNot covered: auth users, storage policies, roles, extensions, project settings (runbook section 6).`);
}

// ------------------------------------------------------------------------------------------------ admin phase (needs the database password)
// Covers what the CLI's temporary login cannot read: the `auth` data (users, identities, MFA factors, password HASHES), the definitions of the
// `auth` and `storage` schemas (policies, triggers, functions), a read-only inventory (roles, extensions, publications, counts). The
// password is typed into pinentry's dialog (the program GnuPG uses): never an argument, file, environment variable of THIS process, or log line.
// Everything it reads is encrypted before it is kept. Restoring these exports is UNVERIFIED until the restore drill proves it.

const AUTH_EXCLUDED_DATA = ["auth.refresh_tokens", "auth.sessions", "auth.audit_log_entries", "auth.one_time_tokens", "auth.flow_state", "auth.schema_migrations"];

function assuanEncode(s) { return String(s).replace(/[%\r\n]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")); }
function assuanDecode(s) { return String(s).replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))); }

/** Asks for a secret in the pinentry dialog and returns it to the caller only. `override` ({cmd,args}) exists for the offline test. */
function askSecret(description, prompt, override) {
  const candidates = override ? [override] : (process.env.CHIUBA_PINENTRY ? [process.env.CHIUBA_PINENTRY] : ["pinentry-w32", "pinentry"]).map((cmd) => ({ cmd, args: [] }));
  const input = `SETTITLE Chiuba backup\nSETDESC ${assuanEncode(description)}\nSETPROMPT ${assuanEncode(prompt)}\nGETPIN\nBYE\n`;
  for (const c of candidates) {
    const r = spawnSync(c.cmd, c.args, { input, encoding: "utf8", env: minimalEnv(), timeout: 5 * 60 * 1000 });
    if (r.error && r.error.code === "ENOENT") continue;
    if (r.error) fail("the password dialog could not run: " + r.error.message);
    const lines = String(r.stdout || "").split(/\r?\n/);
    if (lines.some((l) => l.startsWith("ERR"))) fail("the password dialog was cancelled or failed; nothing was read or written");
    const d = lines.find((l) => l.startsWith("D "));
    if (!d || d.length < 3) fail("no value was entered in the dialog");
    return assuanDecode(d.slice(2));
  }
  fail("no pinentry program found (looked for pinentry-w32 and pinentry; set CHIUBA_PINENTRY)");
}

/** Only a single SELECT/WITH query may ever be sent. (The session is also made read-only by the server setting below.) */
function assertReadOnlySql(sql) {
  const s = String(sql).trim().replace(/\s+/g, " ");
  if (!/^(select|with)\b/i.test(s)) fail("refusing to send a statement that is not a SELECT");
  if (/;\s*\S/.test(s)) fail("refusing to send more than one statement");
  if (/\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|call|do|vacuum|set|reset|lock|comment|into|setval|nextval|dblink|pg_sleep|lo_import|lo_export|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_read_file|pg_ls_dir)\b/i.test(s.replace(/'[^']*'/g, "''"))) fail("refusing to send a statement containing a write keyword");
  return s;
}

const INVENTORY = [
  { name: "roles", sql: "select rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls, rolconnlimit from pg_roles order by 1" },
  { name: "role memberships", sql: "select r.rolname as role, m.rolname as member from pg_auth_members am join pg_roles r on r.oid = am.roleid join pg_roles m on m.oid = am.member order by 1, 2" },
  { name: "role/database settings (names only, values are not read)", sql: "select coalesce(r.rolname, '*') as role, coalesce(d.datname, '*') as db, split_part(c, '=', 1) as setting from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole left join pg_database d on d.oid = s.setdatabase cross join lateral unnest(s.setconfig) as c order by 1, 2, 3" },
  { name: "extensions", sql: "select e.extname, e.extversion, n.nspname as schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace order by 1" },
  { name: "schemas", sql: "select nspname from pg_namespace where nspname !~ '^pg_' and nspname <> 'information_schema' order by 1" },
  { name: "publications", sql: "select p.pubname, p.puballtables, (select count(*) from pg_publication_tables t where t.pubname = p.pubname) as tables from pg_publication p order by 1" },
  { name: "event triggers", sql: "select evtname, evtevent, evtowner::regrole::text as owner from pg_event_trigger order by 1" },
  { name: "triggers in auth and storage", sql: "select event_object_schema || '.' || event_object_table as on_table, trigger_name, action_timing, event_manipulation from information_schema.triggers where event_object_schema in ('auth', 'storage') order by 1, 2" },
  { name: "storage policies (definitions)", sql: "select schemaname || '.' || tablename as on_table, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'storage' order by 1, 2" },
  { name: "scheduled jobs (names and schedules only)", requires: "select to_regclass('cron.job') is not null", sql: "select jobname, schedule, active from cron.job order by 1" },
  { name: "database webhooks (count only)", requires: "select to_regclass('supabase_functions.hooks') is not null", sql: "select count(*) as webhooks from supabase_functions.hooks" },
  { name: "vault secrets (count only, values are never read)", requires: "select to_regclass('vault.secrets') is not null", sql: "select count(*) as vault_secrets from vault.secrets" },
  { name: "auth counts (counts only; no personal data, no hashes)", sql: "select 'auth.users' as what, count(*) as n from auth.users union all select 'auth.users without a phone', count(*) from auth.users where phone is null or phone = '' union all select 'auth.users without an email', count(*) from auth.users where email is null or email = '' union all select 'auth.users with a password hash', count(*) from auth.users where encrypted_password is not null and encrypted_password <> '' union all select 'auth.identities', count(*) from auth.identities union all select 'auth.mfa_factors', count(*) from auth.mfa_factors union all select 'auth users with no public.users row', count(*) from auth.users u where not exists (select 1 from public.users p where p.id = u.id) union all select '... of which in public.admin_users', count(*) from auth.users u where not exists (select 1 from public.users p where p.id = u.id) and exists (select 1 from public.admin_users a where a.user_id = u.id) union all select 'public.users with no auth user', count(*) from public.users p where not exists (select 1 from auth.users u where u.id = p.id)" },
];

function adminConnection(host, ref, password) {
  if (!/^[A-Za-z0-9.-]+$/.test(host || "")) fail("the pooler host has an unexpected form");
  return { PGHOST: host, PGPORT: "5432", PGUSER: `postgres.${ref}`, PGDATABASE: "postgres", PGPASSWORD: password, PGSSLMODE: "require" };   // session pooler on 5432 (dump needs session mode)
}
function authDataDumpArgs(file) { return ["-Fc", "-Z", "6", "--data-only", "--no-owner", "--no-privileges", "--schema=auth", ...AUTH_EXCLUDED_DATA.map((t) => `--exclude-table-data=${t}`), "-f", file]; }
function schemaDumpArgs(file) { return ["-Fp", "--schema-only", "--no-owner", "--no-privileges", "--schema=auth", "--schema=storage", "-f", file]; }

function psqlQuery(conn, sql, secrets) {
  const q = assertReadOnlySql(sql);
  const r = spawnSync(exe("psql"), ["-q", "-X", "-A", "-t", "-F", "|", "-v", "ON_ERROR_STOP=1", "-c", "SET default_transaction_read_only = on", "-c", q],
    { env: minimalEnv(conn), encoding: "utf8", timeout: 120000, maxBuffer: 1 << 26 });
  if (r.error) return { ok: false, error: scrub(r.error.message, secrets) };
  if (r.status !== 0) return { ok: false, error: scrub((r.stderr || "").trim().split(/\r?\n/)[0], secrets).slice(0, 300) };
  return { ok: true, rows: r.stdout.trim() };
}

function componentInventory(conn, dir, secrets) {
  const probe = psqlQuery(conn, "select current_user || '|' || current_setting('server_version_num')", secrets);
  if (!probe.ok) fail("could not connect with the database password: " + probe.error);
  const [user, ver] = probe.rows.split("|");
  if (user !== "postgres") fail(`connected as "${user}", expected "postgres"`);
  if (Number(ver) < 170000) fail(`server version ${ver} is not PostgreSQL 17`);
  const out = [`-- Chiuba database inventory ${new Date().toISOString().slice(0, 10)}; read-only queries; counts and names only`, ""]; const bad = [];
  for (const item of INVENTORY) {
    if (item.requires) { const req = psqlQuery(conn, item.requires, secrets); if (!req.ok) { bad.push(`${item.name}: ${req.error}`); out.push(`-- ${item.name}: FAILED`); continue; } if (req.rows !== "t") { out.push(`-- ${item.name}: not present in this project`, ""); continue; } }
    const res = psqlQuery(conn, item.sql, secrets);
    if (!res.ok) { bad.push(`${item.name}: ${res.error}`); out.push(`-- ${item.name}: FAILED`, ""); continue; }
    out.push(`-- ${item.name}`, res.rows || "(none)", "");
  }
  fs.writeFileSync(path.join(dir, "inventory.txt"), out.join("\n"), { flag: "wx" });
  if (bad.length) fail("inventory queries failed: " + bad.join(" | "));
  return { note: `${INVENTORY.length} queries`, authCounts: (out.join("\n").split("-- auth counts")[1] || "").split("\n").slice(1, 11).filter(Boolean).join("; ") };
}

function runPgDump(conn, args, secrets, what) {
  const r = spawnSync(exe("pg_dump"), args, { env: minimalEnv(conn), stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", timeout: PG_DUMP_TIMEOUT_MS });
  if (r.error && r.error.code === "ETIMEDOUT") fail(`${what}: pg_dump did not finish within 30 minutes`);
  if (r.error) fail(`${what}: pg_dump could not run: ` + scrub(r.error.message, secrets));
  if (r.status !== 0) fail(`${what}: pg_dump failed (exit ${r.status}): ${scrub(r.stderr, secrets).trim().split(/\r?\n/).slice(-3).join(" / ").slice(0, 400)}`);
}
function componentAuthData(conn, dir, secrets) {
  const file = path.join(dir, "auth-data.dump");
  runPgDump(conn, authDataDumpArgs(file), secrets, "auth data");
  const toc = spawnSync(exe("pg_restore"), ["--list", file], { env: minimalEnv(), encoding: "utf8", maxBuffer: 1 << 26 });
  if (toc.status !== 0) fail("auth data: pg_restore cannot read the dump back");
  const must = ["users", "identities"].filter((t) => !new RegExp(`TABLE DATA auth ${t} `).test(toc.stdout));
  if (must.length) fail("auth data: the dump has no data entry for auth." + must.join(", auth."));
  const tables = (toc.stdout.match(/ TABLE DATA auth /g) || []).length;
  return { note: `${tables} auth tables with data (users and identities present); sessions, refresh tokens, audit log, one-time tokens, flow state and schema_migrations deliberately excluded` };
}
function componentSchemas(conn, dir, secrets) {
  const file = path.join(dir, "auth-storage-schema.sql");
  runPgDump(conn, schemaDumpArgs(file), secrets, "auth/storage schema");
  const text = fs.readFileSync(file, "utf8");
  const need = ["CREATE TABLE auth.users", "CREATE TABLE storage.objects", "CREATE TABLE storage.buckets"].filter((s) => !text.includes(s));
  if (need.length) fail("auth/storage schema: expected definitions missing: " + need.join(", "));
  return { note: `${text.split("\n").length} lines; ${(text.match(/CREATE POLICY/g) || []).length} policies, ${(text.match(/CREATE TRIGGER/g) || []).length} triggers; REFERENCE ONLY (diff against a new project; not a restore script)` };
}

async function runAdmin() {
  const ref = validateRef(arg("--project-ref"));
  const pre = [["psql 17.x", fs.existsSync(exe("psql"))], ["pg_dump 17.x", fs.existsSync(exe("pg_dump"))], ["pg_restore 17.x", fs.existsSync(exe("pg_restore"))], ["gpg", spawnSync("gpg", ["--version"]).status === 0], ["tar", spawnSync("tar", ["--version"]).status === 0], ["supabase CLI", spawnSync("supabase", ["--version"], { shell: process.platform === "win32" }).status === 0]];
  const missing = pre.filter((p) => !p[1]).map((p) => p[0]); if (missing.length) fail("prerequisites missing: " + missing.join(", "));
  const stamp = new Date().toISOString().slice(0, 10);
  const encDir = path.join(BACKUP_ROOT, "encrypted");
  const tarName = `chiuba-${ref.slice(0, 8)}-admin-${stamp}.tar.gz`;
  fs.mkdirSync(encDir, { recursive: true });
  for (const n of [tarName + ".gpg", `MANIFEST-admin-${stamp}.txt`, `SHA256SUMS-admin-${stamp}.txt`]) if (fs.existsSync(path.join(encDir, n))) fail(`${n} already exists; refusing to overwrite`);

  const host = temporaryDbEnv(ref).PGHOST;                 // only the pooler host is taken from the CLI; its temporary user and password are discarded
  let password = askSecret(`Database password for project ${ref}. It is used once, in memory, for read-only dumps and queries, and is never written anywhere.`, "Database password:");
  const conn = adminConnection(host, ref, password); const secrets = [password]; password = null;

  ctx.work = path.join(BACKUP_ROOT, `work-admin-${stamp}-${crypto.randomBytes(3).toString("hex")}`);
  fs.mkdirSync(ctx.work);
  const stage = path.join(ctx.work, "admin"); fs.mkdirSync(stage);
  const results = [];
  for (const [name, fn] of [["inventory", componentInventory], ["auth data", componentAuthData], ["auth/storage schema", componentSchemas]]) {
    try { const r = fn(conn, stage, secrets); results.push({ name, ok: true, note: r.note, extra: r.authCounts }); }
    catch (e) { results.push({ name, ok: false, note: e instanceof BackupError ? e.message : "unexpected: " + scrub(e.message, secrets) }); }
  }
  const okCount = results.filter((r) => r.ok).length;
  if (okCount === 0) fail("every component failed: " + results.map((r) => `${r.name}: ${r.note}`).join(" | "));
  const incomplete = results.some((r) => !r.ok);
  fs.writeFileSync(path.join(stage, "components.txt"), results.map((r) => `${r.ok ? "OK    " : "FAILED"}  ${r.name}: ${r.note}`).join("\n") + "\n", { flag: "wx" });
  const files = fs.readdirSync(stage).length;
  packDirectory(ctx.work, "admin", tarName, files);

  const plain = path.join(ctx.work, tarName), dest = path.join(encDir, tarName + ".gpg");
  gpgEncrypt(plain, dest); ctx.encrypted.push(dest);
  const back = path.join(ctx.work, "verify-" + tarName);
  gpgDecrypt(dest, back);
  if (sha256File(back) !== sha256File(plain)) fail(`${tarName}.gpg did not decrypt to identical bytes`);
  fs.rmSync(back);

  const lines = [
    `Chiuba ADMIN-PHASE backup ${stamp}, project ${ref}. ${incomplete ? "INCOMPLETE: at least one component failed (below)." : "All components succeeded."} Local only, not uploaded.`,
    "Contains password HASHES and MFA factor data: handle as the most sensitive file in the backup folder. Encrypted with GnuPG AES-256; the passphrase is not recorded here.",
    "", `${tarName}.gpg  plaintext sha256 ${sha256File(plain)}  encrypted sha256 ${sha256File(dest)}; decrypted copy matched byte for byte`, "",
    ...results.map((r) => `${r.ok ? "OK    " : "FAILED"}  ${r.name}: ${r.note}`),
    ...results.filter((r) => r.extra).map((r) => `counts at backup time: ${r.extra}`),
    "", "Restore of these exports is UNVERIFIED until the restore drill proves it. Not covered here: hosted project settings (use run-config and the checklist), secrets.",
  ];
  fs.writeFileSync(path.join(encDir, `MANIFEST-admin-${stamp}.txt`), lines.join("\n") + "\n", { flag: "wx" });
  fs.writeFileSync(path.join(encDir, `SHA256SUMS-admin-${stamp}.txt`), `${sha256File(dest)} *${tarName}.gpg\n`, { flag: "wx" });
  if (path.dirname(ctx.work) === BACKUP_ROOT && path.basename(ctx.work).startsWith("work-admin-")) fs.rmSync(ctx.work, { recursive: true });
  ctx.work = null; ctx.encrypted = [];
  console.log(`${incomplete ? "INCOMPLETE" : "Done"}. ${dest}\n${results.map((r) => `${r.ok ? "OK    " : "FAILED"}  ${r.name}: ${r.note}`).join("\n")}`);
  if (incomplete) process.exit(2);
}

// ------------------------------------------------------------------------------------ hosted Auth settings (needs a personal access token)
const SECRETISH_KEY = /(secret|pass|password|token|key|private|credential)/i;
/** Replaces secret-bearing values with a marker and reports WHICH fields held a value, so a person knows what to re-enter after a restore. */
function redactConfig(obj) {
  const secretFieldsWithValue = []; const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const isSecretKey = SECRETISH_KEY.test(k);
    const nonEmpty = v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);
    const looksLikeToken = typeof v === "string" && /^(eyJ|sbp_|sb_secret_)|^[A-Za-z0-9+\/_=-]{40,}$/.test(v);
    if ((isSecretKey && nonEmpty && typeof v !== "number" && typeof v !== "boolean") || looksLikeToken) { out[k] = "[REDACTED]"; secretFieldsWithValue.push(k); }
    else out[k] = v;
  }
  return { config: out, secretFieldsWithValue: secretFieldsWithValue.sort() };
}
function mgmtBase() { const b = process.env.CHIUBA_MGMT_API; return b && /^http:\/\/127\.0\.0\.1:\d+$/.test(b) ? b : "https://api.supabase.com"; }   // loopback override exists only for the offline test

async function fetchAuthConfig(ref, token) {
  const res = await fetch(`${mgmtBase()}/v1/projects/${ref}/config/auth`, { method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
  if (res.status === 401 || res.status === 403) fail(`the Management API refused the token (HTTP ${res.status}); it needs the auth_config_read permission`);
  if (!res.ok) fail(`the Management API answered HTTP ${res.status}`);
  const body = await res.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("the Management API answered with an unexpected body");
  return body;
}

async function runConfig() {
  const ref = validateRef(arg("--project-ref"));
  const missing = [["gpg", spawnSync("gpg", ["--version"]).status === 0]].filter((p) => !p[1]); if (missing.length) fail("gpg is missing");
  const stamp = new Date().toISOString().slice(0, 10);
  const encDir = path.join(BACKUP_ROOT, "encrypted"); fs.mkdirSync(encDir, { recursive: true });
  const name = `chiuba-${ref.slice(0, 8)}-hosted-auth-config-${stamp}.json`;
  for (const n of [name + ".gpg", `MANIFEST-config-${stamp}.txt`, `SHA256SUMS-config-${stamp}.txt`]) if (fs.existsSync(path.join(encDir, n))) fail(`${n} already exists; refusing to overwrite`);
  let token = askSecret("Supabase personal access token with the auth_config_read permission. It is used once, in memory, for ONE read-only request, and is never written anywhere.", "Access token:");
  let raw; try { raw = await fetchAuthConfig(ref, token); } finally { token = null; }
  const { config, secretFieldsWithValue } = redactConfig(raw);
  ctx.work = path.join(BACKUP_ROOT, `work-config-${stamp}-${crypto.randomBytes(3).toString("hex")}`); fs.mkdirSync(ctx.work);
  const plain = path.join(ctx.work, name);
  fs.writeFileSync(plain, JSON.stringify({ project: ref, fetched: new Date().toISOString(), note: "Secret-bearing values are replaced by [REDACTED]; secretFieldsWithValue lists what must be re-entered after a restore.", secretFieldsWithValue, config }, null, 2), { flag: "wx" });
  const dest = path.join(encDir, name + ".gpg"); gpgEncrypt(plain, dest); ctx.encrypted.push(dest);
  const back = path.join(ctx.work, "verify-" + name); gpgDecrypt(dest, back);
  if (sha256File(back) !== sha256File(plain)) fail("the encrypted settings file did not decrypt to identical bytes");
  fs.rmSync(back);
  fs.writeFileSync(path.join(encDir, `MANIFEST-config-${stamp}.txt`), [`Chiuba hosted Auth settings export ${stamp}, project ${ref}. One read-only GET of /v1/projects/${ref}/config/auth. Secret values redacted before anything was written.`, `${name}.gpg  plaintext sha256 ${sha256File(plain)}  encrypted sha256 ${sha256File(dest)}; decrypted copy matched`, `${Object.keys(config).length} settings; ${secretFieldsWithValue.length} secret-bearing fields held a value (names only): ${secretFieldsWithValue.join(", ") || "none"}`, "Covers Auth settings only. Not covered: other hosted settings (see docs/HOSTED_SETTINGS_CHECKLIST.md), API keys, JWT secret."].join("\n") + "\n", { flag: "wx" });
  fs.writeFileSync(path.join(encDir, `SHA256SUMS-config-${stamp}.txt`), `${sha256File(dest)} *${name}.gpg\n`, { flag: "wx" });
  if (path.dirname(ctx.work) === BACKUP_ROOT && path.basename(ctx.work).startsWith("work-config-")) fs.rmSync(ctx.work, { recursive: true });
  ctx.work = null; ctx.encrypted = [];
  console.log(`Done. ${dest}\n${Object.keys(config).length} settings exported; ${secretFieldsWithValue.length} secret-bearing fields redacted (re-enter them after a restore).`);
}

// ------------------------------------------------------------------ Auth export WITHOUT the database password (Management API)
// `run-auth-api` reads the three Auth tables through the Management API's read-only query endpoint (POST /v1/projects/{ref}/database/query/read-only,
// Beta) with a project-scoped personal access token that has Database READ only. It sends SELECT statements with explicit column lists (never
// `select *`), pages by id, compares row counts before and after, and encrypts everything before it is kept. Whether the read-only role can see
// the `auth` schema at all is UNVERIFIED: the first requests find out, and a refusal is reported per table. Whether the exported hashes and MFA
// secrets restore to working logins is UNVERIFIED until a restore test proves it. No user record, hash or token is ever printed.

const AUTH_API_PAGE = 500;
const AUTH_API_MAX_PAGES = 400;                      // 200,000 rows per table: far above this project, and a hard stop on a runaway loop
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BCRYPT_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
// Minimum columns to recreate an account, taken from the Supabase Auth server's models (internal/models/{user,identity,factor}.go). Left out on
// purpose: every one-time token and pending-change column (confirmation/recovery/email-change/phone-change/reauthentication tokens), the
// generated columns (users.confirmed_at, identities.email) and the transient last_webauthn_challenge_data.
const AUTH_API_TABLES = [
  { table: "users", file: "auth-users.jsonl",
    required: ["id", "aud", "role", "email", "phone", "encrypted_password", "email_confirmed_at", "phone_confirmed_at", "raw_app_meta_data", "raw_user_meta_data", "created_at", "updated_at", "instance_id"],
    optional: ["is_sso_user", "is_anonymous", "is_super_admin", "banned_until", "last_sign_in_at", "invited_at", "deleted_at"] },
  { table: "identities", file: "auth-identities.jsonl",
    required: ["id", "provider_id", "user_id", "identity_data", "provider", "created_at", "updated_at"], optional: ["last_sign_in_at"] },
  { table: "mfa_factors", file: "auth-mfa-factors.jsonl",
    required: ["id", "user_id", "factor_type", "status", "created_at", "updated_at"],
    optional: ["friendly_name", "secret", "phone", "last_challenged_at", "web_authn_credential", "web_authn_aaguid"] },
];

/** A message that may come from the server: secrets scrubbed, and anything shaped like a hash, e-mail, id or phone number masked. */
function sanitiseServerText(text, secrets) {
  return scrub(text, secrets).replace(/\s+/g, " ").replace(/\$2[aby]\$\S+/g, "[hash]").replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "[id]").replace(/\+?\d{8,}/g, "[number]").slice(0, 200);
}
function assertTokenShape(t) { if (!/^[\x21-\x7e]{8,512}$/.test(String(t || ""))) fail("the token has an unexpected form (it is never shown)"); return t; }

async function mgmtQuery(ref, token, sql, secrets) {
  const q = assertReadOnlySql(sql);
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(`${mgmtBase()}/v1/projects/${ref}/database/query/read-only`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ query: q }), signal: AbortSignal.timeout(60000) });
    } catch (e) { fail("the Management API request failed: " + sanitiseServerText(e && e.message, secrets)); }
    if (res.status === 429 && attempt < 4) {
      const h = res.headers.get("retry-after"); const ra = h === null ? NaN : Number(h);
      await res.text().catch(() => ""); await new Promise((r) => setTimeout(r, 1000 * (Number.isFinite(ra) ? Math.min(Math.max(ra, 0), 30) : 2))); continue;
    }
    if (res.status === 401 || res.status === 403) fail(`the Management API refused the token (HTTP ${res.status}); it needs a token with Database read access to this project`);
    if (!res.ok) fail(`the Management API answered HTTP ${res.status}: ${sanitiseServerText(await res.text().catch(() => ""), secrets)}`);
    let body; try { body = await res.json(); } catch { fail("the Management API answered with something that is not JSON"); }
    if (!Array.isArray(body) || body.some((r) => r === null || typeof r !== "object" || Array.isArray(r))) fail("the Management API answered with an unexpected shape (expected a list of rows)");
    return body;
  }
}

async function authApiCount(ref, token, table, secrets) {
  if (!AUTH_API_TABLES.some((t) => t.table === table)) fail("internal error: unknown table");
  const rows = await mgmtQuery(ref, token, `select count(*) as n from auth.${table}`, secrets);
  const n = rows.length === 1 ? rows[0].n : undefined;
  const v = typeof n === "number" ? n : typeof n === "string" && /^\d+$/.test(n) ? Number(n) : NaN;
  if (!Number.isSafeInteger(v) || v < 0) fail(`auth.${table}: the row count came back malformed`);
  return v;
}

/** The columns the read-only role can see (information_schema lists only columns the role has a privilege on, so this is also the access test). */
async function authApiColumns(ref, token, secrets) {
  const rows = await mgmtQuery(ref, token, "select table_name, column_name from information_schema.columns where table_schema = 'auth' and table_name in ('users', 'identities', 'mfa_factors') order by 1, 2", secrets);
  const out = { users: new Set(), identities: new Set(), mfa_factors: new Set() };
  for (const r of rows) { if (typeof r.table_name !== "string" || typeof r.column_name !== "string" || !out[r.table_name]) fail("the column list came back malformed"); out[r.table_name].add(r.column_name); }
  return out;
}

/** Exports one table to `<dir>/<spec.file>` (JSON lines). Throws on anything that could make the copy incomplete or wrong. */
async function exportAuthTable(ref, token, spec, visible, dir, secrets) {
  if (visible.size === 0) fail(`auth.${spec.table}: no column is visible to the read-only role (no access, or the table does not exist)`);
  const lacking = spec.required.filter((c) => !visible.has(c));
  if (lacking.length) fail(`auth.${spec.table}: required columns are not readable: ${lacking.join(", ")}`);
  const cols = [...spec.required, ...spec.optional.filter((c) => visible.has(c))];
  const absent = spec.optional.filter((c) => !visible.has(c));
  const before = await authApiCount(ref, token, spec.table, secrets);
  const fd = fs.openSync(path.join(dir, spec.file), "wx");
  const stat = { hashBcrypt: 0, hashEmpty: 0, hashOther: 0, withPhone: 0, withEmail: 0, kinds: {} };
  let total = 0, last = null, pages = 0;
  try {
    for (;;) {
      if (++pages > AUTH_API_MAX_PAGES) fail(`auth.${spec.table}: more than ${AUTH_API_MAX_PAGES} pages; stopping`);
      const rows = await mgmtQuery(ref, token, `select ${cols.join(", ")} from auth.${spec.table}${last ? ` where id > '${last}'` : ""} order by id limit ${AUTH_API_PAGE}`, secrets);
      if (rows.length > AUTH_API_PAGE) fail(`auth.${spec.table}: the server returned more rows than requested`);
      let buf = "";
      for (const r of rows) {
        const keys = Object.keys(r);
        if (keys.length !== cols.length || !cols.every((c) => Object.prototype.hasOwnProperty.call(r, c))) fail(`auth.${spec.table}: a row did not have exactly the requested columns`);
        if (typeof r.id !== "string" || !UUID_RE.test(r.id)) fail(`auth.${spec.table}: a row id is not a UUID`);
        if (last !== null && !(r.id > last)) fail(`auth.${spec.table}: ids are not strictly increasing (duplicate or looping page)`);
        last = r.id;
        if (spec.table === "users") {
          const h = r.encrypted_password;
          if (h === null || h === "") stat.hashEmpty++; else if (typeof h === "string" && BCRYPT_RE.test(h)) stat.hashBcrypt++; else stat.hashOther++;
          if (r.phone) stat.withPhone++; if (r.email) stat.withEmail++;
        } else if (spec.table === "identities") stat.kinds[String(r.provider)] = (stat.kinds[String(r.provider)] || 0) + 1;
        else { const k = `${r.factor_type}/${r.status}`; stat.kinds[k] = (stat.kinds[k] || 0) + 1; }
        buf += JSON.stringify(r) + "\n";
      }
      if (buf) fs.writeSync(fd, buf);
      total += rows.length;
      if (rows.length < AUTH_API_PAGE) break;
    }
  } finally { fs.closeSync(fd); }
  const after = await authApiCount(ref, token, spec.table, secrets);
  if (total < Math.min(before, after) || total > Math.max(before, after)) fail(`auth.${spec.table}: exported ${total} rows but the server counted ${before} before and ${after} after`);
  const detail = spec.table === "users" ? `${stat.hashBcrypt} with a bcrypt-format password hash, ${stat.hashEmpty} with none, ${stat.hashOther} in another format; ${stat.withPhone} with a phone, ${stat.withEmail} with an e-mail`
    : Object.entries(stat.kinds).sort().map(([k, n]) => `${k}: ${n}`).join(", ") || "none";
  return { count: total, cols, absent, note: `${total} rows (counted ${before} before, ${after} after); ${detail}` };
}

function authApiTargets(ref, stamp) { return { tarName: `chiuba-${ref.slice(0, 8)}-auth-api-${stamp}.tar.gz`, manifest: `MANIFEST-auth-api-${stamp}.txt`, sums: `SHA256SUMS-auth-api-${stamp}.txt` }; }
function assertAuthApiTargetsFree(encDir, ref, stamp) {
  const t = authApiTargets(ref, stamp);
  for (const n of [t.tarName + ".gpg", t.manifest, t.sums]) if (fs.existsSync(path.join(encDir, n))) fail(`${n} already exists; refusing to overwrite`);
}

/** The whole export. `opts`: backupRoot, stamp, testPassphrase (offline test only; the real run uses GnuPG's own dialog). Returns a result; never prints rows. */
async function authApiRun(ref, token, opts) {
  const { tarName, manifest, sums } = authApiTargets(ref, opts.stamp);
  const encDir = path.join(opts.backupRoot, "encrypted"); fs.mkdirSync(encDir, { recursive: true });
  assertAuthApiTargetsFree(encDir, ref, opts.stamp);
  const secrets = [token];
  const visible = await authApiColumns(ref, token, secrets);        // nothing is created before this succeeds

  ctx.work = path.join(opts.backupRoot, `work-auth-api-${opts.stamp}-${crypto.randomBytes(3).toString("hex")}`);
  fs.mkdirSync(ctx.work);
  const stage = path.join(ctx.work, "auth-api"); fs.mkdirSync(stage);
  const results = [];
  for (const spec of AUTH_API_TABLES) {
    try { const r = await exportAuthTable(ref, token, spec, visible[spec.table], stage, secrets); results.push({ name: `auth.${spec.table}`, ok: true, note: r.note, cols: r.cols, absent: r.absent }); }
    catch (e) {
      fs.rmSync(path.join(stage, spec.file), { force: true });       // a half-written file of hashes is never left behind
      results.push({ name: `auth.${spec.table}`, ok: false, note: e instanceof BackupError ? e.message : "unexpected: " + sanitiseServerText(e && e.message, secrets) });
    }
  }
  if (!results.some((r) => r.ok)) {
    if (path.dirname(ctx.work) === opts.backupRoot && path.basename(ctx.work).startsWith("work-auth-api-")) fs.rmSync(ctx.work, { recursive: true });
    ctx.work = null;
    fail("every table failed: " + results.map((r) => `${r.name}: ${r.note}`).join(" | "));
  }
  const incomplete = results.some((r) => !r.ok);
  const line = (r) => `${r.ok ? "OK    " : "FAILED"}  ${r.name}: ${r.note}`;
  fs.writeFileSync(path.join(stage, "components.txt"), results.map(line).join("\n") + "\n", { flag: "wx" });
  fs.writeFileSync(path.join(stage, "columns.json"), JSON.stringify(Object.fromEntries(results.map((r) => [r.name, r.ok ? { exported: r.cols, optionalNotReadable: r.absent } : "FAILED"])), null, 2), { flag: "wx" });
  const inv = buildInventory(stage);
  fs.writeFileSync(path.join(stage, "inventory.json"), JSON.stringify(inv, null, 2), { flag: "wx" });
  packDirectory(ctx.work, "auth-api", tarName, fs.readdirSync(stage).length);

  const plain = path.join(ctx.work, tarName), dest = path.join(encDir, tarName + ".gpg");
  gpgEncrypt(plain, dest, opts.testPassphrase); ctx.encrypted.push(dest);
  const back = path.join(ctx.work, "verify-" + tarName);
  gpgDecrypt(dest, back, opts.testPassphrase);
  if (sha256File(back) !== sha256File(plain)) fail(`${tarName}.gpg did not decrypt to identical bytes`);
  fs.rmSync(back);

  const lines = [
    `Chiuba AUTH export through the Management API read-only query endpoint ${opts.stamp}, project ${ref}. ${incomplete ? "INCOMPLETE: at least one table failed (below)." : "All three tables exported."} Local only, not uploaded.`,
    "Contains password HASHES and MFA secret data: the most sensitive file in the backup folder. Encrypted with GnuPG AES-256; the passphrase is not recorded here.",
    `Method: POST /v1/projects/${ref}/database/query/read-only, SELECT statements with explicit column lists, ${AUTH_API_PAGE} rows per page ordered by id, row counts compared before and after. Tokens and one-time columns were not requested.`,
    "", `${tarName}.gpg  plaintext sha256 ${sha256File(plain)}  encrypted sha256 ${sha256File(dest)}; decrypted copy matched byte for byte`,
    "Files inside the archive:", ...inv.map((f) => `  ${f.sha256}  ${f.size} bytes  ${f.path}`),
    "", ...results.map(line), ...results.filter((r) => r.ok && r.absent.length).map((r) => `${r.name}: optional columns not readable, so not exported: ${r.absent.join(", ")}`),
    "", "NOT PROVEN: that these password hashes restore to working logins, that the MFA secrets restore to working second factors (they may be encrypted with a key held by Supabase's Auth server, which this does not capture), or that the target project accepts them. Restore is UNVERIFIED until a separate restore test passes.",
    "Not covered here: sessions, refresh tokens, audit log, one-time tokens, hosted settings, secrets.",
  ];
  fs.writeFileSync(path.join(encDir, manifest), lines.join("\n") + "\n", { flag: "wx" });
  fs.writeFileSync(path.join(encDir, sums), `${sha256File(dest)} *${tarName}.gpg\n`, { flag: "wx" });
  if (path.dirname(ctx.work) === opts.backupRoot && path.basename(ctx.work).startsWith("work-auth-api-")) fs.rmSync(ctx.work, { recursive: true });
  ctx.work = null; ctx.encrypted = [];
  return { incomplete, dest, results, manifestText: lines.join("\n") };
}
function authApiSummary(out) { return `${out.incomplete ? "INCOMPLETE" : "Done"}. ${out.dest}\n${out.results.map((r) => `${r.ok ? "OK    " : "FAILED"}  ${r.name}: ${r.note}`).join("\n")}\nRestore is UNVERIFIED: nothing here proves the hashes or MFA secrets restore to working logins.`; }

async function runAuthApi() {
  const ref = validateRef(arg("--project-ref"));
  if (spawnSync("gpg", ["--version"]).status !== 0) fail("gpg is missing");
  const stamp = new Date().toISOString().slice(0, 10);
  const encDir = path.join(BACKUP_ROOT, "encrypted"); fs.mkdirSync(encDir, { recursive: true });
  assertAuthApiTargetsFree(encDir, ref, stamp);                       // before the token is requested
  let token = assertTokenShape(askSecret(`Supabase personal access token scoped to project ${ref} with ONLY Database read access. It is used in memory for read-only SELECT requests and is never written anywhere. Revoke it afterwards.`, "Access token:"));
  let out; try { out = await authApiRun(ref, token, { backupRoot: BACKUP_ROOT, stamp }); } finally { token = null; }
  console.log(authApiSummary(out));
  if (out.incomplete) process.exitCode = 2;
}

// ------------------------------------------------------------------------------------------------ probe-auth-api (access test only)
// The smallest read-only test of whether the token's role can see the Auth tables: ONE query listing column NAMES it can see, and one row COUNT per
// accessible table. It never selects a row, hash, identity, MFA secret or any personal data, writes nothing to disk, and needs no passphrase.

async function authApiProbe(ref, token) {
  const secrets = [token]; const tables = [];
  let visible;
  try { visible = await authApiColumns(ref, token, secrets); }
  catch (e) { return { ok: false, error: e instanceof BackupError ? e.message : "unexpected: " + sanitiseServerText(e && e.message, secrets), tables }; }
  for (const spec of AUTH_API_TABLES) {
    const seen = visible[spec.table];
    const entry = { table: `auth.${spec.table}`, visibleColumns: seen.size, missingRequired: spec.required.filter((c) => !seen.has(c)), count: null, error: null };
    if (seen.size === 0) entry.error = "no column visible to this role (no access, or the table does not exist)";
    else {
      try { entry.count = await authApiCount(ref, token, spec.table, secrets); }
      catch (e) { entry.error = e instanceof BackupError ? e.message : "unexpected: " + sanitiseServerText(e && e.message, secrets); }
    }
    entry.ready = !entry.error && entry.missingRequired.length === 0;
    tables.push(entry);
  }
  return { ok: tables.every((t) => t.ready), error: null, tables };
}
function probeSummary(ref, p) {
  const lines = [`Auth access probe, project ${ref}: ${p.ok ? "SUCCESS, all three tables are readable with every required column" : "NOT READY"}`];
  if (p.error) lines.push(`  request failed: ${p.error}`);
  for (const t of p.tables) lines.push(`  ${t.table}: ${t.error ? "NOT ACCESSIBLE (" + t.error + ")" : `accessible, ${t.visibleColumns} columns visible, ${t.count} rows`}${t.missingRequired.length && !t.error ? `; required columns NOT readable: ${t.missingRequired.join(", ")}` : ""}`);
  lines.push("No rows, hashes, identities or personal data were requested; nothing was written to disk. This does not prove a restore works.");
  return lines.join("\n");
}
async function runProbeAuthApi() {
  const ref = validateRef(arg("--project-ref"));
  let token = assertTokenShape(askSecret(`Supabase personal access token scoped to project ${ref} with ONLY Database read access. It is used in memory for one column-name query and up to three row counts, and is never written anywhere. Revoke it afterwards.`, "Access token:"));
  let p; try { p = await authApiProbe(ref, token); } finally { token = null; }
  console.log(probeSummary(ref, p));
  if (!p.ok) process.exitCode = 2;
}

/** Offline tests for run-auth-api: a mock Management API on loopback; no real service, token or user is involved. */
async function selftestAuthApi(tmp, ok, throws) {
  const http = require("http");
  const TOKEN = "TEST-TOKEN-NOT-REAL-12345";
  const R = (c) => c.repeat(20);                                      // scenario references: aaaa..., bbbb...
  const GOOD = "pjvspgmciblnmmulkena", N = 1203;
  const uid = (i) => `00000000-0000-4000-8000-${i.toString(16).padStart(12, "0")}`;
  const hashOf = (i) => (i <= 3 ? "" : i === 4 ? "not-a-bcrypt-value" : "$2a$10$" + String(i).padStart(53, "x"));
  const phoneOf = (i) => `+23480${String(i).padStart(8, "0")}`;
  const emailOf = (i) => `person${i}@fake-example.test`;
  const FULL = { users: [...AUTH_API_TABLES[0].required, ...AUTH_API_TABLES[0].optional, "confirmation_token", "recovery_token", "email_change_token_new", "confirmed_at"], identities: [...AUTH_API_TABLES[1].required, ...AUTH_API_TABLES[1].optional, "email"], mfa_factors: [...AUTH_API_TABLES[2].required, ...AUTH_API_TABLES[2].optional, "last_webauthn_challenge_data"] };
  const size = (t) => (t === "mfa_factors" ? 2 : N);
  const idOf = (t, i) => (t === "users" ? uid(i) : t === "identities" ? uid(100000 + i) : uid(200000 + i));
  const valOf = (t, i, c) => {
    switch (c) {
      case "id": return idOf(t, i); case "user_id": return uid(i); case "instance_id": return uid(0);
      case "encrypted_password": return hashOf(i); case "phone": return phoneOf(i); case "email": return emailOf(i);
      case "secret": return `FAKESECRET${i}`; case "provider_id": return phoneOf(i); case "provider": return "phone";
      case "identity_data": return { sub: uid(i), phone: phoneOf(i) }; case "raw_app_meta_data": case "raw_user_meta_data": return {};
      case "aud": case "role": return "authenticated"; case "factor_type": return "totp"; case "status": return "verified";
      case "created_at": case "updated_at": return "2026-01-01T00:00:00Z";
      case "is_sso_user": case "is_anonymous": return false;
      case "confirmation_token": case "recovery_token": case "email_change_token_new": return "TRANSIENT-TOKEN-VALUE";
      default: return null;
    }
  };
  const seen = []; const state = {};
  const srv = http.createServer((req, res) => {
    let body = ""; req.on("data", (d) => { body += d; });
    req.on("end", () => {
      let q = ""; try { q = JSON.parse(body).query || ""; } catch { /* malformed */ }
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, query: q });
      const ref = (/^\/v1\/projects\/([a-z]+)\/database\/query\/read-only$/.exec(req.url) || [])[1];
      const send = (code, obj) => { res.statusCode = code; res.setHeader("content-type", "application/json"); res.end(typeof obj === "string" ? obj : JSON.stringify(obj)); };
      if (ref === R("a")) return send(403, { message: "forbidden" });
      if (ref === R("k")) return send(500, `boom for Bearer ${TOKEN} user person9@fake-example.test hash $2a$10$${"y".repeat(53)} id ${uid(7)} phone ${phoneOf(7)}`);
      if (!ref || req.method !== "POST" || req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: "no" });
      if (ref === R("b")) return send(200, { a: 1 });
      if (ref === R("h") && !state.h) { state.h = 1; res.setHeader("retry-after", "0"); return send(429, { message: "slow down" }); }
      const visible = (t) => {
        let c = FULL[t];
        if (ref === R("c")) return [];
        if (ref === R("i")) c = c.filter((x) => !["is_super_admin", "deleted_at"].includes(x));
        if (ref === R("j") && t === "users") c = c.filter((x) => x !== "encrypted_password");
        return c;
      };
      let m;
      if (/information_schema\.columns/.test(q)) return send(200, ["users", "identities", "mfa_factors"].flatMap((t) => visible(t).map((c) => ({ table_name: t, column_name: c }))));
      if ((m = /^select count\(\*\) as n from auth\.(\w+)$/.exec(q))) return send(200, [{ n: String(ref === R("g") ? 10 : size(m[1])) }]);
      if ((m = /^select (.+) from auth\.(\w+)(?: where id > '([0-9a-f-]{36})')? order by id limit (\d+)$/i.exec(q))) {
        const cols = m[1].split(", "), t = m[2], after = ref === R("f") ? null : m[3], limit = Number(m[4]);
        if (ref === R("d") && t === "identities") return send(400, { message: `permission denied for table identities ${phoneOf(5)}` });
        const out = [];
        for (let i = 1; i <= size(t) && out.length < limit; i++) {
          if (after && !(idOf(t, i) > after)) continue;
          const row = {}; for (const c of cols) row[c] = valOf(t, i, c);
          if (ref === R("e")) row.surprise = 1;
          if (ref === R("l")) row.id = "abc";
          out.push(row);
        }
        return send(200, out);
      }
      return send(400, { message: "unsupported" });
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const prevBase = process.env.CHIUBA_MGMT_API; process.env.CHIUBA_MGMT_API = `http://127.0.0.1:${srv.address().port}`;
  const PASS = "selftest-dummy-passphrase";
  const rejects = (p) => p.then(() => null, (e) => (e instanceof BackupError ? e.message : "OTHER: " + e.message));
  const tree = (root) => { try { return fs.readdirSync(root); } catch { return []; } };
  try {
    // ---- a full successful run, then everything checked from the outside ----
    const root = path.join(tmp, "authapi1"); const stamp = "2026-01-02";
    let out;
    try { out = await authApiRun(GOOD, TOKEN, { backupRoot: root, stamp, testPassphrase: PASS }); }
    catch (e) { ok("auth api: a complete run succeeds against the mock Management API", false, e && e.message); return; }   // a failure here is a test failure, not a crash
    const enc = path.join(root, "encrypted"); const t = authApiTargets(GOOD, stamp);
    ok("auth api: a complete run succeeds, is not marked incomplete, and leaves only encrypted outputs (no work folder)", !out.incomplete && tree(root).join() === "encrypted" && tree(enc).sort().join() === [t.manifest, t.sums, t.tarName + ".gpg"].sort().join());
    ok("auth api: every request was a POST to the read-only query path with the bearer token", seen.length > 0 && seen.every((s) => s.method === "POST" && s.url === `/v1/projects/${GOOD}/database/query/read-only` && s.auth === `Bearer ${TOKEN}`));
    const queries = seen.filter((s) => s.url.includes(GOOD)).map((s) => s.query);
    ok("auth api: every query passes the SELECT-only guard and none uses select *", queries.every((q) => throws(() => assertReadOnlySql(q)) === null && !/\*/.test(q.replace(/count\(\*\)/g, ""))));
    ok("auth api: no query asks for a token, one-time, generated or transient column", !queries.some((q) => /confirmation_token|recovery_token|email_change|phone_change|reauthentication|confirmed_at|last_webauthn|refresh_tokens|sessions|one_time/.test(q.replace(/email_confirmed_at|phone_confirmed_at/g, ""))));
    const pageQ = queries.filter((q) => q.includes("from auth.users") && q.includes("order by id"));
    ok("auth api: 1,203 users are fetched in three keyset pages of at most 500", pageQ.length === 3 && !pageQ[0].includes("where") && pageQ[1].includes("where id > '") && pageQ.every((q) => q.endsWith("limit 500")));
    ok("auth api: the SUMS file matches the encrypted archive", fs.readFileSync(path.join(enc, t.sums), "utf8") === `${sha256File(path.join(enc, t.tarName + ".gpg"))} *${t.tarName}.gpg\n`);
    const bundle = path.join(root, "x.tar.gz"), ex = path.join(root, "ex"); fs.mkdirSync(ex);
    gpgDecrypt(path.join(enc, t.tarName + ".gpg"), bundle, PASS);
    ok("auth api: the archive decrypts and unpacks", spawnSync("tar", ["-xzf", "x.tar.gz", "-C", "ex"], { cwd: root, env: minimalEnv() }).status === 0);
    const readJl = (f) => fs.readFileSync(path.join(ex, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const users = readJl("auth-users.jsonl"), idents = readJl("auth-identities.jsonl"), facts = readJl("auth-mfa-factors.jsonl");
    ok("auth api: all 1,203 users, 1,203 identities and 2 factors are in the archive with unique ids", users.length === N && idents.length === N && facts.length === 2 && new Set(users.map((u) => u.id)).size === N);
    ok("auth api: only the minimum columns are present (no token or generated column)", users.every((u) => Object.keys(u).every((k) => AUTH_API_TABLES[0].required.includes(k) || AUTH_API_TABLES[0].optional.includes(k))) && !JSON.stringify(users).includes("TRANSIENT-TOKEN") && !("email" in idents[0]) && !("last_webauthn_challenge_data" in facts[0]));
    ok("auth api: password hashes are kept exactly as received", users[10].encrypted_password === hashOf(11) && users[0].encrypted_password === "");
    const inv = JSON.parse(fs.readFileSync(path.join(ex, "inventory.json"), "utf8"));
    ok("auth api: the inventory checksums match the files inside the archive", inv.length === 5 && inv.every((f) => sha256File(path.join(ex, f.path)) === f.sha256));
    const shown = authApiSummary(out) + "\n" + out.manifestText + "\n" + fs.readFileSync(path.join(enc, t.manifest), "utf8");
    ok("auth api: neither the summary nor the manifest contains the token, a hash, a phone, an e-mail or a user id", ![TOKEN, "$2a$10$", "+23480", "fake-example.test", uid(1), "FAKESECRET"].some((s) => shown.includes(s)));
    ok("auth api: the manifest counts hash formats and says restore is not proven", shown.includes("1199 with a bcrypt-format") && shown.includes("3 with none") && shown.includes("1 in another format") && /NOT PROVEN/.test(shown) && /UNVERIFIED/.test(shown));

    // ---- overwrite protection ----
    const before = tree(enc).map((n) => [n, sha256File(path.join(enc, n))]); const reqs = seen.length;
    const again = await rejects(authApiRun(GOOD, TOKEN, { backupRoot: root, stamp, testPassphrase: PASS }));
    ok("auth api: a second run on the same day refuses to overwrite, makes no request, changes no file", again && again.includes("refusing to overwrite") && seen.length === reqs && JSON.stringify(before) === JSON.stringify(tree(enc).map((n) => [n, sha256File(path.join(enc, n))])));

    // ---- permission errors, malformed responses ----
    const r403 = await rejects(authApiRun(R("a"), TOKEN, { backupRoot: path.join(tmp, "authapi2"), stamp, testPassphrase: PASS }));
    ok("auth api: a refused token is a clear failure that does not repeat the token, and creates nothing", r403 && r403.includes("403") && !r403.includes(TOKEN) && tree(path.join(tmp, "authapi2")).join() === "encrypted" && tree(path.join(tmp, "authapi2", "encrypted")).length === 0);
    const rNone = await rejects(authApiRun(R("c"), TOKEN, { backupRoot: path.join(tmp, "authapi3"), stamp, testPassphrase: PASS }));
    ok("auth api: a role that cannot see the auth tables fails every table, and leaves no work folder or output", rNone && rNone.includes("no column is visible") && tree(path.join(tmp, "authapi3")).join() === "encrypted" && tree(path.join(tmp, "authapi3", "encrypted")).length === 0);
    const rObj = await rejects(authApiRun(R("b"), TOKEN, { backupRoot: path.join(tmp, "authapi4"), stamp, testPassphrase: PASS }));
    ok("auth api: a body that is not a list of rows is refused", rObj && rObj.includes("unexpected shape"));
    const r500 = await rejects(authApiRun(R("k"), TOKEN, { backupRoot: path.join(tmp, "authapi5"), stamp, testPassphrase: PASS }));
    ok("auth api: a server error that echoes the token, a hash, an e-mail, an id and a phone is shown with all of them masked", r500 && r500.includes("500") && ![TOKEN, "$2a$", "fake-example", uid(7), "+23480"].some((s) => r500.includes(s)));
    const rGuard = await rejects(mgmtQuery(GOOD, TOKEN, "delete from auth.users", [TOKEN])); const nReq = seen.length;
    ok("auth api: a non-SELECT statement is refused before any request is made", rGuard && rGuard.includes("not a SELECT") && seen.length === nReq);

    // ---- one table fails: the rest is saved, the run is INCOMPLETE, the failed file is not kept ----
    const rootP = path.join(tmp, "authapi6");
    const part = await authApiRun(R("d"), TOKEN, { backupRoot: rootP, stamp, testPassphrase: PASS });
    ok("auth api: a table-level permission error marks the run INCOMPLETE but saves the other tables", part.incomplete && part.results.map((r) => r.ok).join() === "true,false,true" && part.results[1].note.includes("400") && !part.results[1].note.includes("+23480") && tree(path.join(rootP, "encrypted")).length === 3);
    const bp = path.join(rootP, "p.tar.gz"), exP = path.join(rootP, "ex"); fs.mkdirSync(exP);
    gpgDecrypt(path.join(rootP, "encrypted", authApiTargets(R("d"), stamp).tarName + ".gpg"), bp, PASS);
    spawnSync("tar", ["-xzf", "p.tar.gz", "-C", "ex"], { cwd: rootP, env: minimalEnv() });
    ok("auth api: the failed table's file is absent from the archive and the manifest says INCOMPLETE", !fs.existsSync(path.join(exP, "auth-identities.jsonl")) && fs.existsSync(path.join(exP, "auth-users.jsonl")) && fs.readFileSync(path.join(rootP, "encrypted", authApiTargets(R("d"), stamp).manifest), "utf8").includes("INCOMPLETE"));

    // ---- table-level checks on their own ----
    let tblN = 0;
    const full = async (ref, i) => { const dir = path.join(tmp, "tbl" + tblN++); fs.mkdirSync(dir); const v = await authApiColumns(ref, TOKEN, [TOKEN]); return exportAuthTable(ref, TOKEN, AUTH_API_TABLES[i], v[AUTH_API_TABLES[i].table], dir, [TOKEN]); };
    ok("auth api: a row with an extra column is refused", (await rejects(full(R("e"), 2)) || "").includes("exactly the requested columns"));
    ok("auth api: a row id that is not a UUID is refused", (await rejects(full(R("l"), 2)) || "").includes("not a UUID"));
    ok("auth api: a page that repeats (looping server) is stopped by the strictly-increasing check", (await rejects(full(R("f"), 0)) || "").includes("strictly increasing"));
    ok("auth api: a row count that disagrees with the server's count is refused", (await rejects(full(R("g"), 0)) || "").includes("exported"));
    const lacking = await rejects(full(R("j"), 0));
    ok("auth api: a required column the role cannot read (the password hash) fails that table and names the column", lacking && lacking.includes("encrypted_password"));
    const opt = await full(R("i"), 0);
    ok("auth api: optional columns the role cannot read are recorded as absent, not guessed", opt.absent.join() === "is_super_admin,deleted_at" && !opt.cols.includes("is_super_admin"));
    const before429 = seen.length; const rows429 = await mgmtQuery(R("h"), TOKEN, "select count(*) as n from auth.users", [TOKEN]);
    ok("auth api: a 429 is retried after the advised wait and then succeeds", Array.isArray(rows429) && seen.length - before429 === 2);
    ok("auth api: a token with a line break or too short is refused without echoing it", throws(() => assertTokenShape("abc\r\nX-Evil: 1")) !== null && throws(() => assertTokenShape("short")) !== null && !String(throws(() => assertTokenShape("abc\r\nX-Evil: 1"))).includes("X-Evil") && throws(() => assertTokenShape("sbp_" + "a".repeat(40))) === null);
    // ---- probe-auth-api: access test only ----
    const treeBefore = JSON.stringify(tree(tmp)); const p0 = seen.length;
    const pr = await authApiProbe(GOOD, TOKEN); const pq = seen.slice(p0).map((s) => s.query);
    ok("probe: success on the mock, with the right counts and no failure", pr.ok && pr.tables.map((x) => x.count).join() === `${N},${N},2` && pr.tables.every((x) => x.ready));
    ok("probe: exactly four requests: one column-name query and one count per table", pq.length === 4 && /information_schema\.columns/.test(pq[0]) && pq.slice(1).every((q) => /^select count\(\*\) as n from auth\.(users|identities|mfa_factors)$/.test(q)));
    ok("probe: no query selects a row, a hash, a secret or a personal column, and all pass the SELECT-only guard", pq.every((q) => throws(() => assertReadOnlySql(q)) === null && !/encrypted_password|secret|phone|email|identity_data|order by|limit|where id/.test(q.replace(/table_name in \('users', 'identities', 'mfa_factors'\) order by 1, 2$/, ""))));
    const ptext = probeSummary(GOOD, pr);
    ok("probe: the summary names tables and counts only: no token, hash, phone, e-mail, user id or secret", ptext.includes("SUCCESS") && ptext.includes(`${N} rows`) && ![TOKEN, "$2a$", "+23480", "fake-example", uid(1), "FAKESECRET"].some((x) => ptext.includes(x)));
    ok("probe: writes nothing to disk", JSON.stringify(tree(tmp)) === treeBefore);
    let m0 = seen.length; const pNone = await authApiProbe(R("c"), TOKEN);
    ok("probe: a role with no access is reported NOT READY after ONE request (no counts attempted)", !pNone.ok && pNone.tables.every((x) => x.error && x.count === null) && seen.length - m0 === 1 && probeSummary(R("c"), pNone).includes("NOT ACCESSIBLE"));
    m0 = seen.length; const p403 = await authApiProbe(R("a"), TOKEN);
    ok("probe: a refused token is a clear failure after one request, without the token", !p403.ok && p403.error.includes("403") && !p403.error.includes(TOKEN) && seen.length - m0 === 1 && !probeSummary(R("a"), p403).includes(TOKEN));
    const pJ = await authApiProbe(R("j"), TOKEN);
    ok("probe: a table whose required column (the hash) is unreadable is NOT READY and names the column", !pJ.ok && pJ.tables[0].missingRequired.join() === "encrypted_password" && pJ.tables[1].ready && probeSummary(R("j"), pJ).includes("encrypted_password"));
    const pB = await authApiProbe(R("b"), TOKEN); const pK = await authApiProbe(R("k"), TOKEN);
    ok("probe: a malformed body is NOT READY; a server error echoing secrets is masked", !pB.ok && pB.error.includes("unexpected shape") && !pK.ok && ![TOKEN, "$2a$", "fake-example", uid(7), "+23480"].some((x) => pK.error.includes(x)));

    ok("auth api: the minimum-column lists contain no token column", AUTH_API_TABLES.every((s) => ![...s.required, ...s.optional].some((c) => /token|confirmed_at$/.test(c) && !/^(email|phone)_confirmed_at$/.test(c))));
  } finally {
    if (prevBase === undefined) delete process.env.CHIUBA_MGMT_API; else process.env.CHIUBA_MGMT_API = prevBase;
    srv.closeAllConnections(); srv.close(); ctx.work = null; ctx.encrypted = [];
  }
}

// --------------------------------------------------------------------------------------------------------- offline self-test

async function selftest() {
  const results = []; const ok = (name, cond, detail) => results.push({ name, pass: !!cond, detail });
  const throws = (fn) => { try { fn(); return null; } catch (e) { return e instanceof BackupError ? e.message : "OTHER: " + e.message; } };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chiuba-backup-selftest-"));
  try {
    // project reference
    ok("ref: a 20-letter reference is accepted", throws(() => validateRef("pjvspgmciblnmmulkena")) === null);
    for (const bad of [undefined, "", "../..", "pjvspgmciblnmmulkena1", "PJVSPGMCIBLNMMULKENA", "short"]) ok(`ref: rejects ${JSON.stringify(bad)}`, throws(() => validateRef(bad)) !== null);

    // credential parsing and project-specific user suffix
    const ref = "pjvspgmciblnmmulkena"; const PW = "s3cr3t-Value_ABC";
    const good = `#!/bin/sh\nexport PGHOST="aws-0-eu-west-1.pooler.supabase.com"\nexport PGPORT="5432"\nexport PGUSER="cli_login_postgres.${ref}"\nexport PGPASSWORD="${PW}"\nexport PGDATABASE="postgres"\npg_dump ...`;
    const parsed = parseCredentialOutput(good, ref);
    ok("credentials: parsed from double-quoted exports", parsed.PGUSER === `cli_login_postgres.${ref}` && parsed.PGPASSWORD === PW && parsed.PGDATABASE === "postgres");
    ok("credentials: single quotes accepted", parseCredentialOutput(good.replace(/"/g, "'"), ref).PGPORT === "5432");
    ok("credentials: database name defaults to postgres when absent", parseCredentialOutput(good.replace(/^export PGDATABASE.*$/m, ""), ref).PGDATABASE === "postgres");
    ok("credentials: ONLY the five PG variables are kept", Object.keys(parsed).sort().join() === "PGDATABASE,PGHOST,PGPASSWORD,PGPORT,PGUSER");
    const wrongUser = throws(() => parseCredentialOutput(good.replace(`.${ref}`, ".abcdefghijklmnopqrst"), ref));
    ok("credentials: a user for ANOTHER project is refused", wrongUser && wrongUser.includes("does not belong"));
    const missingPw = throws(() => parseCredentialOutput(good.replace(/^export PGPASSWORD.*$/m, ""), ref));
    ok("credentials: a missing password is refused, and the message names the variable only", missingPw && missingPw.includes("PGPASSWORD") && !missingPw.includes(PW));
    ok("credentials: a hostile host is refused", throws(() => parseCredentialOutput(good.replace("aws-0-eu-west-1.pooler.supabase.com", "a;rm -rf /"), ref)) !== null);
    ok("scrub: hides the password in a message", !scrub(`FATAL password ${PW} rejected`, [PW]).includes(PW));

    // minimal environment
    process.env.SUPABASE_SERVICE_ROLE_KEY = "selftest-not-a-real-key"; process.env.PGPASSWORD = "selftest-not-a-real-password";
    const env = minimalEnv({ PGHOST: "h" });
    ok("env: nothing secret is inherited from the parent", !("SUPABASE_SERVICE_ROLE_KEY" in env) && !("PGPASSWORD" in env) && env.PGHOST === "h");
    delete process.env.SUPABASE_SERVICE_ROLE_KEY; delete process.env.PGPASSWORD;

    // structure
    const toc = ["; Archive created", "123; 1259 16400 TABLE public a owner", "124; 0 16400 TABLE DATA public a owner", "125; 1259 16401 TABLE public \"b c\" owner", "126; 0 16401 TABLE DATA public \"b c\" owner", "127; 3256 1 POLICY public a p owner", "128; 1255 1 FUNCTION public f() owner", "129; 1259 1 INDEX public i owner", "130; 2606 1 CONSTRAINT public a c owner", "131; 1259 1 ROW SECURITY public a owner", "132; 1259 1 ROW SECURITY public \"b c\" owner"].join("\n");
    const s = summariseToc(toc);
    ok("structure: counts types and finds tables with data", s.counts.TABLE === 2 && s.counts["TABLE DATA"] === 2 && s.tables.join("|") === "a|b c" && s.counts["ROW SECURITY"] === 2);
    const ref2 = { TABLE: 2, "TABLE DATA": 2, POLICY: 1, FUNCTION: 1, INDEX: 1, CONSTRAINT: 1, "ROW SECURITY": 2 };
    ok("structure: identical to the reference passes with no warning", (() => { const c = compareStructure(s.counts, ref2); return !c.errors.length && !c.warnings.length; })());
    ok("structure: a table without a data entry is an ERROR", compareStructure({ ...s.counts, "TABLE DATA": 1 }, ref2).errors.length > 0);
    ok("structure: 20% fewer tables is an ERROR", compareStructure({ ...s.counts, TABLE: 8, "TABLE DATA": 8 }, { ...ref2, TABLE: 10 }).errors.length > 0);
    ok("structure: all policies gone is an ERROR", compareStructure({ ...s.counts, POLICY: 0 }, ref2).errors.length > 0);
    const grown = compareStructure({ ...s.counts, POLICY: 3 }, ref2);
    ok("structure: a legitimate change is a WARNING only", !grown.errors.length && grown.warnings.some((w) => w.startsWith("POLICY")));

    // inventory + tar with relative paths + gpg round trip, all on disposable files
    const work = path.join(tmp, "work"); fs.mkdirSync(path.join(work, "storage", "objects", "b1", "sub"), { recursive: true });
    fs.writeFileSync(path.join(work, "storage", "objects", "b1", "sub", "f.txt"), "hello");
    fs.writeFileSync(path.join(work, "storage", "objects", "b1", "empty.bin"), "");
    fs.writeFileSync(path.join(work, "storage", "buckets.json"), "[]"); fs.writeFileSync(path.join(work, "storage", "inventory.json"), "[]");
    const inv = buildInventory(path.join(work, "storage", "objects"));
    ok("inventory: path, size and sha256 for every file, zero-byte file included", inv.length === 2 && inv.every((f) => /^[0-9a-f]{64}$/.test(f.sha256)) && inv.find((f) => f.path === "b1/sub/f.txt").size === 5 && inv.find((f) => f.path === "b1/empty.bin").size === 0);
    ok("pack: tar works with an absolute backup folder (relative paths, cwd set) and counts files", throws(() => packDirectory(work, "storage", "s.tar.gz", inv.length + 2)) === null && fs.existsSync(path.join(work, "s.tar.gz")));
    ok("pack: a wrong expected file count is an ERROR", (throws(() => packDirectory(work, "storage", "s2.tar.gz", 99)) || "").includes("holds"));

    const PASS = "selftest-dummy-passphrase";   // throwaway, for disposable files only; the real run uses the interactive dialog
    const plain = path.join(work, "p.dump"); fs.writeFileSync(plain, crypto.randomBytes(5000));
    const enc = path.join(work, "p.dump.gpg"), back = path.join(work, "back.dump");
    ok("gpg: encrypts with absolute Windows paths", throws(() => gpgEncrypt(plain, enc, PASS)) === null && fs.existsSync(enc));
    ok("gpg: refuses to overwrite an existing .gpg", (throws(() => gpgEncrypt(plain, enc, PASS)) || "").includes("refusing to overwrite"));
    ok("gpg: decrypts to identical bytes", throws(() => gpgDecrypt(enc, back, PASS)) === null && sha256File(back) === sha256File(plain));
    ok("gpg: a wrong passphrase decrypts nothing", (throws(() => gpgDecrypt(enc, path.join(work, "bad.dump"), "wrong")) || "").includes("could not be decrypted") && !fs.existsSync(path.join(work, "bad.dump")));
    ok("gpg: the encrypted file does not contain the plaintext", !fs.readFileSync(enc).includes(fs.readFileSync(plain).subarray(0, 64)));

    // failure report: names the staged folder, deletes nothing
    ctx.work = work; ctx.encrypted = [enc];
    const lines = []; const orig = console.error; console.error = (m) => lines.push(String(m));
    reportFailure("simulated failure"); console.error = orig;
    const text = lines.join("\n");
    ok("failure report: names the staged folder, how to remove it, and the unverified .gpg", text.includes(work) && text.includes("Remove-Item") && text.includes("UNENCRYPTED") && text.includes("p.dump.gpg"));
    ok("failure report: deleted nothing", fs.existsSync(plain) && fs.existsSync(enc));
    ctx.work = null; ctx.encrypted = [];

    // ---- admin phase: password prompt, read-only SQL guard, dump arguments, connection, settings redaction, settings fetch ----
    ok("assuan: percent-encoding round-trips %, newline and carriage return", assuanDecode(assuanEncode("a%b\nc\rd")) === "a%b\nc\rd" && !assuanEncode("x\ny").includes("\n"));
    const stub = (name, body) => { const f = path.join(tmp, name); fs.writeFileSync(f, body); return { cmd: process.execPath, args: [f] }; };
    const PINLINES = (extra) => `process.stdin.resume();let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{ if(!/GETPIN/.test(s)) process.exit(3); process.stdout.write('OK Pleased to meet you\\nOK\\nOK\\nOK\\n${extra}OK closing\\n'); });`;
    ok("pinentry: returns the typed value, decoding the protocol escapes", askSecret("d", "p", stub("pin_ok.js", PINLINES("D pa%25ss%0Aword\\n"))) === "pa%ss\nword");
    const cancelled = throws(() => askSecret("d", "p", stub("pin_cancel.js", PINLINES("ERR 83886179 Operation cancelled\\n"))));
    ok("pinentry: a cancelled dialog is a clean failure", cancelled && cancelled.includes("cancelled"));
    ok("pinentry: an empty entry is refused", (throws(() => askSecret("d", "p", stub("pin_empty.js", PINLINES("")))) || "").includes("no value"));
    ok("pinentry: the description reaches the dialog, escaped, and the secret never appears in the error", (() => { const m = throws(() => askSecret("line1\nline2", "p", stub("pin_echo.js", "process.stdin.resume();process.stdin.on('data',()=>{});process.stdin.on('end',()=>process.exit(0));"))); return m !== null && !m.includes("line"); })());
    ok("pinentry: a missing program is reported, not guessed", (throws(() => askSecret("d", "p", { cmd: path.join(tmp, "no-such-program"), args: [] })) || "").includes("no pinentry"));

    const hostile = ["delete from public.users", "select 1; drop table public.users", "with a as (delete from t returning 1) select * from a", "select * into evil from public.users", "update t set a = 1", "select pg_terminate_backend(1)", "select nextval('s')", "select lo_import('/etc/passwd')", "  insert into t values (1)", "select 1 /* ok */; select 2", "show all", "begin", "explain analyze select 1"];
    ok("sql guard: every inventory query and its precondition is accepted", INVENTORY.every((q) => throws(() => assertReadOnlySql(q.sql)) === null && (!q.requires || throws(() => assertReadOnlySql(q.requires)) === null)));
    ok("sql guard: every write, multi-statement or dangerous-function sample is refused", hostile.every((q) => throws(() => assertReadOnlySql(q)) !== null));
    ok("sql guard: a write keyword inside a string literal is not a false alarm", throws(() => assertReadOnlySql("select 'drop table x' as note")) === null);
    ok("inventory: the auth query selects only counts and constants (no hash, phone, email, token or metadata column)", (() => { const q = INVENTORY.find((x) => x.name.startsWith("auth counts")).sql; const lists = [...q.matchAll(/select\s+(.*?)\s+from/gi)].map((m) => m[1]); return lists.length >= 9 && lists.every((l) => /^('[^']*'( as \w+)?,\s*)?count\(\*\)( as \w+)?$/i.test(l) || l === "1"); })());

    const a = authDataDumpArgs("out.dump"), sc = schemaDumpArgs("out.sql");
    ok("auth dump: data-only, auth schema only, transient tables excluded, no destructive flag, no credential", a.includes("--data-only") && a.includes("--schema=auth") && ["auth.refresh_tokens", "auth.sessions", "auth.audit_log_entries", "auth.one_time_tokens", "auth.flow_state", "auth.schema_migrations"].every((t) => a.includes(`--exclude-table-data=${t}`)) && !a.some((x) => /--clean|--create|--schema=public|postgres:\/\/|-W|--password/.test(x)));
    ok("schema dump: schema-only, auth and storage only, reference output", sc.includes("--schema-only") && sc.includes("--schema=auth") && sc.includes("--schema=storage") && !sc.includes("--data-only") && !sc.some((x) => /--clean|--create|postgres:\/\//.test(x)));
    const conn = adminConnection("aws-0-eu-west-1.pooler.supabase.com", "pjvspgmciblnmmulkena", "pw");
    ok("connection: postgres.<ref>, session-mode port 5432, TLS required, database postgres", conn.PGUSER === "postgres.pjvspgmciblnmmulkena" && conn.PGPORT === "5432" && conn.PGSSLMODE === "require" && conn.PGDATABASE === "postgres");
    ok("connection: a hostile host is refused", throws(() => adminConnection("a b;x", "pjvspgmciblnmmulkena", "pw")) !== null);

    const cfg = { site_url: "https://example.test", uri_allow_list: "https://a.test,https://b.test", jwt_exp: 3600, smtp_pass: "hunter-pass-value", smtp_host: "smtp.example.test", sms_twilio_auth_token: "tw-token-value", external_apple_secret: "", external_google_client_id: "123.apps.example", hook_custom_access_token_secrets: ["v1,whsec_x"], mfa_totp_enroll_enabled: true, mailer_templates_recovery_content: "<h2>Reset your password</h2><p>Click the link below to continue with your account.</p>", unknown_blob: "A".repeat(48), security_captcha_secret: "cap" };
    const red = redactConfig(cfg); const dumpedText = JSON.stringify(red);
    ok("settings redaction: secret-bearing values are replaced and nothing secret remains in the output", !/hunter-pass-value|tw-token-value|whsec_x|A{40}|"cap"/.test(dumpedText) && red.config.smtp_pass === "[REDACTED]");
    ok("settings redaction: ordinary settings, numbers, booleans and long templates are kept", red.config.site_url === cfg.site_url && red.config.jwt_exp === 3600 && red.config.mfa_totp_enroll_enabled === true && red.config.smtp_host === cfg.smtp_host && red.config.mailer_templates_recovery_content === cfg.mailer_templates_recovery_content && red.config.external_google_client_id === cfg.external_google_client_id);
    ok("settings redaction: lists which secret fields held a value (and not the empty one)", JSON.stringify([...red.secretFieldsWithValue].sort()) === JSON.stringify(["hook_custom_access_token_secrets", "security_captcha_secret", "smtp_pass", "sms_twilio_auth_token", "unknown_blob"].sort()) && !red.secretFieldsWithValue.includes("external_apple_secret"));

    const http = require("http"); const seen = [];
    const srv = http.createServer((req, res) => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
      if (req.url.includes("/pjvspgmciblnmmulkena/") && req.headers.authorization === "Bearer TEST-TOKEN-NOT-REAL") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ site_url: "https://x.test", smtp_pass: "p" })); }
      else if (req.url.includes("/aaaaaaaaaaaaaaaaaaaa/")) { res.statusCode = 500; res.end("boom"); }
      else if (req.url.includes("/bbbbbbbbbbbbbbbbbbbb/")) { res.setHeader("content-type", "application/json"); res.end("[1,2]"); }
      else { res.statusCode = 401; res.end("no"); }
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const prevBase = process.env.CHIUBA_MGMT_API; process.env.CHIUBA_MGMT_API = `http://127.0.0.1:${srv.address().port}`;
    try {
      const body = await fetchAuthConfig("pjvspgmciblnmmulkena", "TEST-TOKEN-NOT-REAL");
      ok("settings fetch: ONE read-only GET of the auth-config path with the bearer token", body.site_url === "https://x.test" && seen.length === 1 && seen[0].method === "GET" && seen[0].url === "/v1/projects/pjvspgmciblnmmulkena/config/auth" && seen[0].auth === "Bearer TEST-TOKEN-NOT-REAL");
      const rej = await fetchAuthConfig("pjvspgmciblnmmulkena", "WRONG-TOKEN").then(() => null, (e) => e.message);
      ok("settings fetch: a refused token is a clear failure that does not repeat the token", rej && rej.includes("401") && !rej.includes("WRONG-TOKEN"));
      ok("settings fetch: a server error is a failure", (await fetchAuthConfig("aaaaaaaaaaaaaaaaaaaa", "t").then(() => null, (e) => e.message) || "").includes("500"));
      ok("settings fetch: an unexpected body is a failure", (await fetchAuthConfig("bbbbbbbbbbbbbbbbbbbb", "t").then(() => null, (e) => e.message) || "").includes("unexpected"));
      ok("settings fetch: every request was a GET", seen.every((s) => s.method === "GET"));
    } finally { if (prevBase === undefined) delete process.env.CHIUBA_MGMT_API; else process.env.CHIUBA_MGMT_API = prevBase; srv.closeAllConnections(); srv.close(); }
    process.env.CHIUBA_MGMT_API = "http://evil.example"; const base = mgmtBase(); delete process.env.CHIUBA_MGMT_API;
    ok("settings fetch: the base URL cannot be redirected to a non-loopback host", base === "https://api.supabase.com");

    await selftestAuthApi(tmp, ok, throws);

  } finally {
    if (path.basename(tmp).startsWith("chiuba-backup-selftest-") && path.dirname(tmp) === os.tmpdir()) fs.rmSync(tmp, { recursive: true, force: true });
  }
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} passed. Connected to nothing; used only disposable files in the system temp folder (removed).`);
  process.exitCode = failed ? 1 : 0;      // let the event loop drain (process.exit() during closing network handles crashes libuv on Windows)
}

const cmd = process.argv[2];
if (cmd === "check") check();
else if (cmd === "selftest") selftest().catch((e) => { console.error("selftest crashed:", e.message); process.exitCode = 1; });   // exitCode, not exit(): exiting with network handles closing crashes libuv on Windows
else if (cmd === "run-admin") runAdmin().catch((e) => { reportFailure(e instanceof BackupError ? e.message : "unexpected: " + e.message); process.exit(1); });
else if (cmd === "probe-auth-api") runProbeAuthApi().catch((e) => { console.error("ERROR: " + (e instanceof BackupError ? e.message : "unexpected: " + e.message)); process.exit(1); });
else if (cmd === "run-auth-api") runAuthApi().catch((e) => { reportFailure(e instanceof BackupError ? e.message : "unexpected: " + e.message); process.exit(1); });
else if (cmd === "run-config") runConfig().catch((e) => { reportFailure(e instanceof BackupError ? e.message : "unexpected: " + e.message); process.exit(1); });
else if (cmd === "run") run().catch((e) => { reportFailure(e instanceof BackupError ? e.message : "unexpected: " + e.message); process.exit(1); });
else { console.log("usage: chiuba-backup.js check | selftest | run --project-ref <ref> [--no-storage] | run-admin --project-ref <ref> | run-config --project-ref <ref> | run-auth-api --project-ref <ref> | probe-auth-api --project-ref <ref>"); process.exit(2); }
