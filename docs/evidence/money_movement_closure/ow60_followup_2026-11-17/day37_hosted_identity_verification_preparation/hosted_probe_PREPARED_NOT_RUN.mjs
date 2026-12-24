// DAY 37: PREPARED, NOT RUN. Read-only hosted identity probe for public.staff_whoami() (Stage 3.2a). Needs founder approval A3 (and A4 for the secret-key control) BEFORE it is run.
// It sends ONLY HTTP GET requests (PostgREST runs GET in a READ ONLY transaction; staff_whoami is STABLE and writes nothing). It never calls staff_revoke_member or any write function.
// Safety rules built in:
//  * credentials come from environment variables, are never printed, never written to disk, and never put in a URL;
//  * the output contains ONLY: case id, HTTP status, a short error code, an allow-listed reason code, the sorted KEY NAMES of a success body, and true/false checks. Response bodies are never printed;
//  * it refuses to run unless the URL host is the Chiuba-dev project host, and unless the approval flag is given;
//  * it stops at the FIRST unexpected result: no retry, no alternative credential, no weaker check.
// Usage (founder's own terminal):  node hosted_probe_PREPARED_NOT_RUN.mjs --approval A3 --out <logfile> [--include-secret-key-control --approval-secret A4]
// Environment:  PROBE_SUPABASE_URL, PROBE_PUBLISHABLE_KEY, PROBE_FOUNDER_TOKEN (aal2), PROBE_EXPECTED_USER_ID (the founder's auth user id),
//               optional PROBE_AAL1_TOKEN, PROBE_CUSTOMER_TOKEN, PROBE_EXPIRED_TOKEN, PROBE_SECRET_KEY (A4 only).
import fs from "node:fs";
import http from "node:http";
import https from "node:https";

const EXPECTED_HOST = "pjvspgmciblnmmulkena.supabase.co";
const MOCK_OK = process.env.PROBE_SELFTEST_ALLOW_HOST;                       // set only by the local self-test, never on a real run
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? (args[i + 1] ?? "") : null; };
const out = flag("--out");
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
const stop = (msg, code = 2) => { log(`STOP: ${msg}`); if (out) fs.writeFileSync(out, lines.join("\n") + "\n"); process.exit(code); };

if (flag("--approval") !== "A3") stop("founder approval A3 not given (--approval A3). Nothing was sent.");
if (!out) stop("--out <logfile> is required. Nothing was sent.");
const base = (process.env.PROBE_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
let host = "";
try { host = new URL(base).host; } catch { stop("PROBE_SUPABASE_URL missing or invalid. Nothing was sent."); }
if (host !== EXPECTED_HOST && host !== MOCK_OK) stop(`the URL host is not the approved Chiuba-dev project (${EXPECTED_HOST}). Nothing was sent.`);

const need = (n) => { const v = (process.env[n] ?? "").trim(); if (!v) stop(`${n} is not set. Nothing was sent.`); return v; };
const optional = (n) => (process.env[n] ?? "").trim() || null;
const pub = need("PROBE_PUBLISHABLE_KEY");
if (pub.startsWith("sb_secret_")) stop("PROBE_PUBLISHABLE_KEY looks like a SECRET key. Refusing.");
const founder = need("PROBE_FOUNDER_TOKEN");
const expectedUser = need("PROBE_EXPECTED_USER_ID").toLowerCase();

function claims(t) { try { return JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString("utf8")); } catch { return null; } }
const REASONS = /^(no_verified_claims|wrong_role|bad_subject|aal2_required|expired_or_no_exp|anonymous_session|not_active_administrator|ambiguous_administrator|role_required|missing_permission)$/;

function get(path, headers) {
  return new Promise((resolve) => {
    const u = new URL(base + path);
    const lib = u.protocol === "http:" ? http : https;
    const req = lib.request(u, { method: "GET", headers, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { let j = null; try { j = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* not json */ } resolve({ status: res.statusCode ?? 0, json: j }); });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve({ status: 0, json: null }));
    req.end();
  });
}
const rpc = (headers) => get("/rest/v1/rpc/staff_whoami", { Accept: "application/json", ...headers });
const summarize = (r) => {
  const code = r.json && typeof r.json.code === "string" ? r.json.code.slice(0, 12) : "-";
  const d = r.json && typeof r.json.details === "string" ? r.json.details : "";
  const reason = REASONS.test(d) ? d : "-";
  const keys = r.status === 200 && r.json && typeof r.json === "object" ? Object.keys(r.json).sort().join(",") : "-";
  return { code, reason, keys };
};

// "refused" = HTTP 401 or 403, never 2xx, never a body carrying identity fields.
const refused = (r) => (r.status === 401 || r.status === 403) && !(r.json && ("user_id" in r.json || "admin_user_id" in r.json));
const WHOAMI_KEYS = ["admin_user_id", "derived_from", "is_wildcard", "permission_keys", "role_id", "role_name", "user_id"].join(",");

async function run(id, label, headers, expect) {
  const r = await rpc(headers);
  const s = summarize(r);
  const ok = expect(r, s);
  log(`${id} | ${label} | http=${r.status} code=${s.code} reason=${s.reason} keys=${s.keys} | ${ok ? "AS_EXPECTED" : "UNEXPECTED"}`);
  if (!ok) stop(`${id} did not behave as expected. Stopping. No retry, no other credential, nothing was changed (GET only).`, 3);
  return r;
}

log(`DAY37 hosted identity probe (read-only GET staff_whoami) host=${host} started=${new Date().toISOString()}`);
const fc = claims(founder);
const expOk = typeof fc?.exp === "number";
log(`LOCAL token check (no network): aal2=${fc?.aal === "aal2"} exp_is_number=${expOk} exp_in_future=${expOk && fc.exp > Date.now() / 1000} minutes_left=${expOk ? Math.round((fc.exp - Date.now() / 1000) / 60) : "n/a"} sub_matches_expected=${String(fc?.sub ?? "").toLowerCase() === expectedUser} is_anonymous_claim=${fc?.is_anonymous === true}`);
if (!(fc?.aal === "aal2" && expOk && fc.exp > Date.now() / 1000 + 120)) stop("the founder token is not a fresh aal2 token (needs more than 2 minutes left). Nothing was sent. Obtain a fresh aal2 session; do not weaken the probe.");

const F = { apikey: pub, Authorization: `Bearer ${founder}` };
// P1: the positive case
await run("P1", "founder aal2 token + publishable key", F, (r, s) => r.status === 200 && s.keys === WHOAMI_KEYS && String(r.json.user_id).toLowerCase() === expectedUser && r.json.derived_from === "verified_jwt_claims_and_database_rows");
log("P1 detail (booleans only): user_id_matches_expected=true; keys_exactly_as_designed=true");
// P2: injected claim headers must not change who the database says the caller is
const impostor = "11111111-1111-4111-8111-111111111111";
const inj = { "request.jwt.claims": JSON.stringify({ role: "authenticated", sub: impostor, aal: "aal2", exp: 4102444800 }), "x-jwt-claims": "{}", "request.jwt.claim.sub": impostor, "x-forwarded-user": impostor };
await run("P2", "founder token + injected claim headers (must still be the founder)", { ...F, ...inj }, (r) => r.status === 200 && String(r.json.user_id).toLowerCase() === expectedUser);
// negatives
await run("N1", "publishable key alone, no user token", { apikey: pub }, (r) => refused(r));
await run("N1b", "publishable key alone + injected claim headers", { apikey: pub, ...inj }, (r) => refused(r));
await run("N5", "invalid bearer: not a JWT", { apikey: pub, Authorization: "Bearer not.a.jwt" }, (r) => refused(r));
await run("N5b", "invalid bearer: empty", { apikey: pub, Authorization: "Bearer " }, (r) => refused(r));
await run("N5c", "wrong scheme", { apikey: pub, Authorization: `Basic ${Buffer.from("a:b").toString("base64")}` }, (r) => refused(r));
{
  // N5d: forged = the founder's real header and payload with the signature replaced by garbage
  const p = founder.split(".");
  const forged = `${p[0]}.${p[1]}.${Buffer.from("not-the-signature-0123456789").toString("base64url")}`;
  await run("N5d", "forged: valid-looking header/payload, wrong signature", { apikey: pub, Authorization: `Bearer ${forged}` }, (r) => refused(r));
}
const aal1 = optional("PROBE_AAL1_TOKEN");
if (aal1) await run("N6", "founder token with aal1", { apikey: pub, Authorization: `Bearer ${aal1}` }, (r, s) => refused(r) && (s.reason === "aal2_required" || s.reason === "-"));
else log("N6 | founder aal1 token | SKIPPED (PROBE_AAL1_TOKEN not provided)");
const cust = optional("PROBE_CUSTOMER_TOKEN");
if (cust) await run("N3", "customer (non-administrator) token", { apikey: pub, Authorization: `Bearer ${cust}` }, (r) => refused(r));
else log("N3 | customer token | SKIPPED (PROBE_CUSTOMER_TOKEN not provided)");
const expd = optional("PROBE_EXPIRED_TOKEN");
if (expd) await run("N4", "expired token", { apikey: pub, Authorization: `Bearer ${expd}` }, (r) => r.status === 401);
else log("N4 | expired token | SKIPPED (PROBE_EXPIRED_TOKEN not provided)");
if (args.includes("--include-secret-key-control")) {
  if (flag("--approval-secret") !== "A4") stop("approval A4 (use of the secret key for ONE negative control) not given. Stopping before N2; nothing was sent with the secret key.");
  const sk = need("PROBE_SECRET_KEY");
  if (!sk.startsWith("sb_secret_")) stop("PROBE_SECRET_KEY does not look like a secret key. Refusing.");
  await run("N2", "secret key alone as apikey, no user token (service role must have NO execute on the function)", { apikey: sk }, (r) => refused(r));
} else log("N2 | secret key alone | NOT RUN (needs --include-secret-key-control and approval A4)");
log(`DONE: every executed case behaved as expected. Writes performed: none (GET only). finished=${new Date().toISOString()}`);
fs.writeFileSync(out, lines.join("\n") + "\n");
