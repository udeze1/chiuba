// DAY 37 self-test of the PREPARED probe against a LOCAL MOCK HTTP server on 127.0.0.1 (no hosted system, no real credential: every token and key here is a fabricated string).
// It proves the probe's own behaviour: approval gating, host allow-list, GET-only, no token/key in output, success path, and a STOP (exit 3) when a mock "database" wrongly lets a case through.
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const probe = path.join(dir, "hosted_probe_PREPARED_NOT_RUN.mjs");
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const mk = (p, sig = "VALIDSIG") => `${b64({ alg: "HS256", typ: "JWT" })}.${b64(p)}.${sig}`;
const USER = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const now = Math.floor(Date.now() / 1000);
const T = {
  founder: mk({ sub: USER, role: "authenticated", aal: "aal2", exp: now + 3000 }),
  aal1: mk({ sub: USER, role: "authenticated", aal: "aal1", exp: now + 3000 }),
  cust: mk({ sub: "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb", role: "authenticated", aal: "aal1", exp: now + 3000 }),
  expired: mk({ sub: USER, role: "authenticated", aal: "aal2", exp: now - 600 }),
};
const PUB = "sb_publishable_FAKE_FOR_SELFTEST", SEC = "sb_secret_FAKE_FOR_SELFTEST";
let leakyMode = false; const seen = [];

const server = http.createServer((req, res) => {
  seen.push(`${req.method} ${req.url.split("?")[0]}`);
  const auth = req.headers.authorization ?? ""; const tok = auth.replace(/^Bearer /, "");
  const send = (st, o) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (leakyMode && !auth) return send(200, { admin_user_id: "x", user_id: USER, derived_from: "verified_jwt_claims_and_database_rows", is_wildcard: true, permission_keys: [], role_id: "r", role_name: "n" });
  if (!auth) return send(req.headers.apikey === SEC ? 403 : 401, { code: "42501", message: "permission denied for function staff_whoami" });
  if (!tok.endsWith(".VALIDSIG")) return send(401, { code: "PGRST301", message: "JWT invalid" });
  const p = JSON.parse(Buffer.from(tok.split(".")[1], "base64url").toString());
  if (p.exp < now) return send(401, { code: "PGRST303", message: "JWT expired" });
  if (p.aal !== "aal2") return send(403, { code: "42501", message: "staff identity not established", details: "aal2_required" });
  if (p.sub !== USER) return send(403, { code: "42501", message: "x", details: "not_active_administrator" });
  return send(200, { admin_user_id: "11111111-aaaa-4aaa-8aaa-111111111111", user_id: USER, role_id: "r", role_name: "Owner", is_wildcard: true, permission_keys: ["manage_admins"], derived_from: "verified_jwt_claims_and_database_rows" });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const env = (extra = {}) => ({ ...process.env, PROBE_SELFTEST_ALLOW_HOST: `127.0.0.1:${port}`, PROBE_SUPABASE_URL: `http://127.0.0.1:${port}`, PROBE_PUBLISHABLE_KEY: PUB, PROBE_FOUNDER_TOKEN: T.founder, PROBE_EXPECTED_USER_ID: USER, PROBE_AAL1_TOKEN: T.aal1, PROBE_CUSTOMER_TOKEN: T.cust, PROBE_EXPIRED_TOKEN: T.expired, PROBE_SECRET_KEY: SEC, ...extra });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "d37-"));
const run = (a, e) => new Promise((resolve) => { const c = spawn(process.execPath, [probe, ...a], { env: e }); let o = ""; c.stdout.on("data", (d) => (o += d)); c.stderr.on("data", (d) => (o += d)); c.on("close", (code) => resolve({ status: code, stdout: o })); });
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} | ${name}${extra ? " | " + extra : ""}`); };

let r = await run(["--out", path.join(tmp, "a.log")], env());
check("S1 refuses without approval A3 (exit 2, nothing sent)", r.status === 2 && /approval A3 not given/.test(r.stdout) && seen.length === 0);
r = await run(["--approval", "A3", "--out", path.join(tmp, "b.log")], env({ PROBE_SUPABASE_URL: "https://example.supabase.co", PROBE_SELFTEST_ALLOW_HOST: "" }));
check("S2 refuses a host that is not the approved Chiuba-dev project (nothing sent)", r.status === 2 && /not the approved Chiuba-dev/.test(r.stdout) && seen.length === 0);
r = await run(["--approval", "A3", "--out", path.join(tmp, "c.log")], env({ PROBE_PUBLISHABLE_KEY: SEC }));
check("S3 refuses a secret key supplied as the publishable key", r.status === 2 && /looks like a SECRET/.test(r.stdout) && seen.length === 0);
r = await run(["--approval", "A3", "--out", path.join(tmp, "d.log")], env({ PROBE_FOUNDER_TOKEN: T.aal1 }));
check("S4 refuses a founder token that is not aal2 (nothing sent)", r.status === 2 && /not a fresh aal2/.test(r.stdout) && seen.length === 0);
r = await run(["--approval", "A3", "--out", path.join(tmp, "e.log")], env());
const outAll = r.stdout + (fs.existsSync(path.join(tmp, "e.log")) ? fs.readFileSync(path.join(tmp, "e.log"), "utf8") : "");
check("S5 full run against a correct mock: exit 0, every case AS_EXPECTED, N2 not run without A4", r.status === 0 && !/UNEXPECTED/.test(outAll) && /N2 \| secret key alone \| NOT RUN/.test(outAll), `cases_as_expected=${(outAll.match(/AS_EXPECTED/g) || []).length}`);
check("S6 GET only (no POST/PATCH/DELETE ever sent)", seen.length > 0 && seen.every((s) => s.startsWith("GET /rest/v1/rpc/staff_whoami")), `requests=${seen.length}`);
const secrets = [T.founder, T.aal1, T.cust, T.expired, PUB, SEC, T.founder.split(".")[1], T.founder.split(".")[2]];
check("S7 no token, key or token fragment appears in the output or the log", secrets.every((s) => !outAll.includes(s)));
check("S8 the output carries no email/name-like response body (only codes, key names, booleans)", !/Owner|manage_admins|permission denied|JWT invalid/.test(outAll));
r = await run(["--approval", "A3", "--out", path.join(tmp, "f.log"), "--include-secret-key-control"], env());
check("S9 secret-key control refused without A4 (stops before sending the secret key)", r.status === 2 && /A4/.test(r.stdout));
const before = seen.length;
r = await run(["--approval", "A3", "--out", path.join(tmp, "g.log"), "--include-secret-key-control", "--approval-secret", "A4"], env());
check("S10 with A4 the secret-key control runs and is refused by the mock", r.status === 0 && /N2 .*AS_EXPECTED/.test(r.stdout) && seen.length > before);
leakyMode = true;
r = await run(["--approval", "A3", "--out", path.join(tmp, "h.log")], env());
check("S11 mutation: a database that lets the no-token case through makes the probe STOP (exit 3) and flag UNEXPECTED", r.status === 3 && /N1 .*UNEXPECTED/.test(r.stdout) && /STOP: N1/.test(r.stdout));
check("S12 after that stop nothing further was sent (no later case ran)", !/N5 \|/.test(r.stdout));
server.close(); fs.rmSync(tmp, { recursive: true, force: true });
console.log(`SELFTEST: ${results.filter(Boolean).length} passed, ${results.filter((x) => !x).length} failed`);
process.exit(results.every(Boolean) ? 0 : 1);
