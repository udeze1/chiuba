// DAY 49 (PREPARED, NOT RUN): harmless hosted identity probe, to be run ONLY after the founder approves it, by the FOUNDER, in their OWN terminal:   node day49_identity_probe_NOT_RUN.mjs
// It signs in as the founder through the real Supabase Auth password flow, then makes three READ-ONLY-in-effect calls to the identity-bound function with a FABRICATED token hash:
//   A  founder token + fabricated hash       -> expected HTTP 200 {"outcome":"invalid"}   (proves the database accepted the verified claims: role authenticated, a uuid subject, aal, a future exp, not anonymous)
//   B  publishable key only (anonymous role) -> expected refusal 401/403                  (the function is not callable anonymously)
//   C  founder token with one signature character changed -> expected 401                 (the gateway/PostgREST verifies the signature)
// The fabricated hash matches no invitation, so the function returns before it writes anything (staff_accept_core: lock, then SELECT ... WHERE token_hash, NOT FOUND -> 'invalid').
// PRIVACY: the password and the key are typed at hidden prompts; nothing secret is printed, logged, written to disk or sent anywhere except Supabase. The token is held in memory only and discarded. Only statuses, outcome words and boolean facts are printed.
import crypto from "node:crypto";
import readline from "node:readline";

const URL_BASE = "https://pjvspgmciblnmmulkena.supabase.co";   // Chiuba-dev. The script refuses any other address.
const ask = (label, hidden) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) { rl._writeToOutput = (s) => { if (s.includes(label)) process.stdout.write(s); else if (s.includes("\n") || s.includes("\r")) process.stdout.write("\n"); }; }
  rl.question(label, (a) => { rl.close(); resolve(a.trim()); });
});
const decode = (jwt) => { try { return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")); } catch { return null; } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const email = await ask("Founder sign-in email: ", false);
const password = await ask("Password (hidden): ", true);
const key = await ask("Chiuba-dev PUBLISHABLE key, starts with sb_publishable_ (hidden): ", true);
if (!key.startsWith("sb_publishable_")) { console.log("STOP: that is not a publishable key. Nothing was sent."); process.exit(2); }

const post = async (path, headers, body) => { const r = await fetch(`${URL_BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }); const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch { /* not json */ } return { status: r.status, j }; };

const login = await post("/auth/v1/token?grant_type=password", { apikey: key }, { email, password });
if (login.status !== 200 || !login.j.access_token) { console.log(`STOP: sign-in did not succeed (HTTP ${login.status}). Nothing else was sent.`); process.exit(3); }
let token = login.j.access_token; const claims = decode(token) ?? {};
console.log("--- claim facts (values are NOT shown)");
console.log(`role=${claims.role}  aal=${claims.aal}  is_anonymous=${claims.is_anonymous === true}  sub_is_uuid=${UUID.test(String(claims.sub))}  sub_equals_user_id=${claims.sub === login.j.user?.id}  expires_in_minutes=${Math.round(((claims.exp ?? 0) - Date.now() / 1000) / 60)}  email_confirmed=${Boolean(login.j.user?.email_confirmed_at)}`);

const fabricated = crypto.createHash("sha256").update(`day49-fabricated-${crypto.randomUUID()}`).digest("hex");   // matches nothing; never stored
const rpc = (bearer) => post("/rest/v1/rpc/staff_accept_invitation", { apikey: key, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, { p_token_hash: fabricated });
const show = (name, expect, r, ok) => console.log(`${name}: HTTP ${r.status}  outcome=${r.j?.outcome ?? "-"}  code=${r.j?.code ?? "-"}  expected: ${expect}  => ${ok ? "AS EXPECTED" : "UNEXPECTED - STOP, do not retry"}`);

const A = await rpc(token); show("A founder token + fabricated hash", "200 outcome=invalid", A, A.status === 200 && A.j?.outcome === "invalid");
const B = await rpc(null); show("B anonymous (publishable key only)", "401 or 403, no outcome", B, (B.status === 401 || B.status === 403) && B.j?.outcome === undefined);
const sig = token.split(".")[2]; const tampered = token.slice(0, token.length - sig.length) + sig.slice(0, -2) + (sig.slice(-2) === "AA" ? "BB" : "AA");
const C = await rpc(tampered); show("C tampered signature", "401", C, C.status === 401);
token = ""; // discarded
const all = A.status === 200 && A.j?.outcome === "invalid" && (B.status === 401 || B.status === 403) && C.status === 401;
console.log(all ? "RESULT: all three as expected. No invitation, administrator or seat was created (the founder will confirm with a read-only check)." : "RESULT: NOT as expected. Stop here and report these lines. Do not retry and do not use any other access path.");
process.exit(all ? 0 : 4);
