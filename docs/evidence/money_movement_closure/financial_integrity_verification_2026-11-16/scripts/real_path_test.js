// REAL service_role credential path: the actual service JWT sent over HTTP to PostgREST, which switches to the service_role database role exactly as the backend's supabase-js client does.
// Local disposable stack only (127.0.0.1). Keys are read from the local tools folder at run time and never printed.
const { execFileSync } = require("child_process");
const path = require("path");
const BASE = process.argv[2];                                               // e.g. http://127.0.0.1:54388
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(BASE || "")) { console.log("REFUSED: not a local address"); process.exit(2); }
const envjs = path.join(process.env.USERPROFILE || process.env.HOME, "chiuba-tools", "rehearsal_env.js");
const SERVICE = execFileSync("node", [envjs, "service"], { encoding: "utf8" }).trim();
const ANON = execFileSync("node", [envjs, "anon"], { encoding: "utf8" }).trim();
const PFX = process.argv[3] ?? "";
const hdr = (k, extra = {}) => ({ apikey: k, Authorization: "Bearer " + k, "Content-Type": "application/json", ...extra });
const call = async (method, p, key, body, extra) => { const r = await fetch(BASE + p, { method, headers: hdr(key, extra), body: body === undefined ? undefined : JSON.stringify(body) }); let t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, body: j }; };
const code = (r) => (r.body && typeof r.body === "object" ? `${r.body.code ?? ""} ${String(r.body.message ?? "").slice(0, 70)}` : String(r.body).slice(0, 70));
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}  [${detail}]`); };

(async () => {
  const accts = (await call("GET", `${PFX}/accounts?select=id,balance,account_status,account_type&account_type=eq.user_main&order=balance.asc`, SERVICE)).body;
  const A = accts[0]; const before = A.balance;
  check("service_role can READ accounts", Array.isArray(accts) && accts.length >= 2, `rows=${accts.length}`);
  let r = await call("PATCH", `${PFX}/accounts?id=eq.${A.id}`, SERVICE, { balance: 99999999 });
  check("service_role PATCH accounts.balance is REFUSED", r.status === 403 || r.status === 401, `HTTP ${r.status} ${code(r)}`);
  r = await call("PATCH", `${PFX}/accounts?id=eq.${A.id}`, SERVICE, { balance: 99999999, account_status: "active" });
  check("service_role PATCH balance mixed with a legitimate column is REFUSED", r.status === 403, `HTTP ${r.status} ${code(r)}`);
  r = await call("DELETE", `${PFX}/accounts?id=eq.${A.id}`, SERVICE);
  check("service_role DELETE account is REFUSED", r.status === 403, `HTTP ${r.status} ${code(r)}`);
  r = await call("POST", `${PFX}/accounts`, SERVICE, { account_number: "9000000001", account_type: "user_main", owner_type: "user", balance: 5000000, currency: "NGN" });
  check("service_role INSERT account is REFUSED", r.status === 403, `HTTP ${r.status} ${code(r)}`);
  r = await call("PATCH", `${PFX}/accounts?id=eq.${A.id}`, SERVICE, { account_status: "frozen", updated_at: new Date().toISOString() }, { Prefer: "return=representation" });
  check("service_role PATCH account_status (legitimate freeze) WORKS", r.status === 200 && r.body[0]?.account_status === "frozen", `HTTP ${r.status}`);
  r = await call("PATCH", `${PFX}/accounts?id=eq.${A.id}`, SERVICE, { account_status: "active", updated_at: new Date().toISOString() }, { Prefer: "return=representation" });
  check("service_role PATCH account_status (unfreeze) WORKS", r.status === 200 && r.body[0]?.account_status === "active", `HTTP ${r.status}`);

  const L = (await call("GET", `${PFX}/ledger_entries?select=id&limit=1`, SERVICE)).body;
  check("service_role can READ ledger_entries", Array.isArray(L) && L.length === 1, `rows=${L.length}`);
  r = await call("PATCH", `${PFX}/ledger_entries?id=eq.${L[0].id}`, SERVICE, { amount: 1 });
  check("service_role PATCH ledger entry is REFUSED", r.status === 403, `HTTP ${r.status} ${code(r)}`);
  r = await call("DELETE", `${PFX}/ledger_entries?id=eq.${L[0].id}`, SERVICE);
  check("service_role DELETE ledger entry is REFUSED", r.status === 403, `HTTP ${r.status} ${code(r)}`);
  r = await call("POST", `${PFX}/ledger_entries`, SERVICE, { account_id: A.id, transaction_id: "cccccccc-0000-4000-8000-000000000001", entry_type: "credit", amount: 999999, balance_before: 0, balance_after: 999999 });
  check("service_role INSERT ledger entry directly is REFUSED", r.status === 403, `HTTP ${r.status} ${code(r)}`);

  r = await call("POST", `${PFX}/audit_logs`, SERVICE, { action: "real_path_test", entity_type: "test", actor_type: "system", outcome: "succeeded", source: "system", reason: "real credential path test" });
  check("service_role INSERT audit_logs (legitimate) WORKS", r.status === 201, `HTTP ${r.status}`);
  r = await call("PATCH", `${PFX}/audit_logs?action=eq.real_path_test`, SERVICE, { reason: "rewritten" });
  check("service_role PATCH audit_logs is REFUSED", r.status === 403, `HTTP ${r.status} ${code(r)}`);
  r = await call("DELETE", `${PFX}/audit_logs?action=eq.real_path_test`, SERVICE);
  check("service_role DELETE audit_logs is REFUSED", r.status === 403, `HTTP ${r.status} ${code(r)}`);

  const tx = "cccccccc-0000-4000-8000-0000000000a1";
  r = await call("POST", `${PFX}/transactions`, SERVICE, { id: tx, transaction_type: "deposit", status: "pending", total_amount: 1234, currency: "NGN" });
  check("service_role creates a transaction row (legitimate)", r.status === 201, `HTTP ${r.status}`);
  r = await call("POST", `${PFX}/rpc/process_ledger_credit`, SERVICE, { p_account_id: A.id, p_transaction_id: tx, p_amount: 1234, p_description: "real path deposit" });
  const after1 = (await call("GET", `${PFX}/accounts?id=eq.${A.id}&select=balance`, SERVICE)).body[0].balance;
  check("legitimate deposit through the real RPC path WORKS and credits the balance", r.status === 200 && after1 === before + 1234, `HTTP ${r.status} balance ${before} -> ${after1}`);
  r = await call("POST", `${PFX}/rpc/process_ledger_credit`, SERVICE, { p_account_id: A.id, p_transaction_id: tx, p_amount: 1234, p_description: "real path deposit REPLAY" });
  const after2 = (await call("GET", `${PFX}/accounts?id=eq.${A.id}&select=balance`, SERVICE)).body[0].balance;
  check("the same deposit replayed is REFUSED (idempotency) and the balance is unchanged", r.status >= 400 && after2 === after1, `HTTP ${r.status} ${code(r)} | balance stays ${after2}`);

  for (const [who, key] of [["anon", ANON]]) {
    r = await call("PATCH", `${PFX}/accounts?id=eq.${A.id}`, key, { balance: 1 });
    check(`${who} PATCH accounts.balance is REFUSED`, r.status === 401 || r.status === 403, `HTTP ${r.status} ${code(r)}`);
    r = await call("GET", `${PFX}/accounts?select=id&limit=1`, key);
    check(`${who} cannot even READ accounts`, r.status === 401 || r.status === 403, `HTTP ${r.status} ${code(r)}`);
  }
  const fin = (await call("GET", `${PFX}/accounts?id=eq.${A.id}&select=balance`, SERVICE)).body[0].balance;
  console.log(`\nfinal balance of the test account: ${fin} (start ${before}, one legitimate +1234 deposit)`);
  console.log(`\nSUMMARY: ${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log("ERROR", e.message); process.exit(1); });
