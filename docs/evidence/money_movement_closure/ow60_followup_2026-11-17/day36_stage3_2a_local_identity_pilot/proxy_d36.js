// Local-only shim for the Stage 1 closure live tests: supabase-js talks to <url>/rest/v1/...; a bare PostgREST serves at the root. This strips the
// prefix, answers the small subset of GoTrue admin calls the tests use (against the LOCAL scratch database only) and adds FAULT INJECTION so a test
// can reproduce what a real network does to an answer:
//   drop_request   the connection is closed BEFORE the request reaches PostgREST: nothing happens in the database (a timeout before commit).
//   drop_response  the request is forwarded and PostgREST/PostgreSQL finish it (the statement COMMITS), then the connection to the client is closed
//                  without an answer (a lost response after commit).
// Control: POST /__fault {"match":"process_group_contribution_split","mode":"drop_response","count":1}   DELETE /__fault clears all.
// Listens on 127.0.0.1 only.
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const { execFileSync } = require("child_process");
const path = require("path");
const UP = { host: "127.0.0.1", port: 54368 };
const LISTEN = 54369;
const PSQL = path.join(process.env.HOME || process.env.USERPROFILE, "chiuba-tools", "pgsql", "bin", "psql.exe");
const psql = sql => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", "opfund_verify_d36", "-At", "-c", sql], { encoding: "utf8" });

let faults = [];
const takeFault = url => {
  const i = faults.findIndex(f => url.includes(f.match) && f.count > 0);
  if (i < 0) return null;
  faults[i].count--; return faults[i];
};

function control(req, res) {
  let body = ""; req.on("data", d => body += d); req.on("end", () => {
    if (req.method === "DELETE") { faults = []; res.writeHead(200); return res.end("{}"); }
    const f = JSON.parse(body || "{}"); faults.push({ match: f.match, mode: f.mode, count: f.count ?? 1 });
    res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ faults }));
  });
}

const JWT_SECRET = fs.readFileSync(path.join(process.env.HOME || process.env.USERPROFILE, "chiuba-tools", "rehearsal_jwt_secret.txt"), "utf8").trim();
const b64u = b => Buffer.from(b).toString("base64").split("=").join("").split("+").join("-").split("/").join("_");
const signJwt = claims => { const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64u(JSON.stringify(claims)); const sig = crypto.createHmac("sha256", JWT_SECRET).update(h + "." + p).digest(); return h + "." + p + "." + b64u(sig); };
const verifyJwt = t => { const [h, p, sig] = String(t || "").split("."); if (!h || !p || !sig) return null; const want = b64u(crypto.createHmac("sha256", JWT_SECRET).update(h + "." + p).digest()); if (want !== sig) return null; const c = JSON.parse(Buffer.from(p.split("-").join("+").split("_").join("/"), "base64").toString()); return c.exp && c.exp * 1000 < Date.now() ? null : c; };
const CREDS = new Map();      // local shim only: email(lowercase) -> { id, password }, so a password login can be answered like GoTrue (the tests create users through this same shim)
const PHONES = new Map();   // local shim only: bare phone -> id, so createUser can answer 'already registered' like GoTrue
const USERS = new Map();    // local shim only: id -> { id, email, phone }, so listUsers can answer
const REFRESH = new Map();  // local shim only: refresh_token -> { id, email, sid }
const EMAILS = new Map();   // local shim only: remembers the email given at creation so a lookup can answer like GoTrue (confirmed when email_confirm was true)
function authShim(req, res) {
  let body = ""; req.on("data", d => body += d); req.on("end", () => {
    const send = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    try {
      if (req.method === "POST" && /^\/auth\/v1\/admin\/users\/?$/.test(req.url)) {
        const b = JSON.parse(body || "{}"); const id = crypto.randomUUID();
        const barePhone = b.phone ? String(b.phone).split("+").join("") : null;
        const dupPhone = !!(barePhone && PHONES.has(barePhone)), dupEmail = !!(b.email && CREDS.has(String(b.email).toLowerCase()));
        if (dupPhone || dupEmail) { const what = dupPhone ? "phone number" : "email address"; return send(422, { code: 422, error_code: dupPhone ? "phone_exists" : "email_exists", msg: "A user with this " + what + " has already been registered", message: "A user with this " + what + " has already been registered" }); }
        if (barePhone) PHONES.set(barePhone, id); USERS.set(id, { id, email: b.email ?? null, phone: barePhone });
        psql(`insert into auth.users(id) values ('${id}')`); if (b.email) { EMAILS.set(id, { email: b.email, confirmed: !!b.email_confirm }); CREDS.set(String(b.email).toLowerCase(), { id, password: b.password ?? null }); }
        return send(200, { id, aud: "authenticated", role: "authenticated", email: b.email ?? null, phone: b.phone ?? null, created_at: new Date().toISOString() });
      }
      if (req.method === "POST" && req.url.startsWith("/auth/v1/token?grant_type=password")) {
        const b = JSON.parse(body || "{}"); const c = CREDS.get(String(b.email || "").toLowerCase());
        if (!c || c.password === null || c.password !== b.password) return send(400, { error: "invalid_grant", error_description: "Invalid login credentials", code: 400, msg: "Invalid login credentials" });
        const sid = crypto.randomUUID(), now = Math.floor(Date.now() / 1000), email = EMAILS.get(c.id)?.email ?? b.email;
        const claims = { aud: "authenticated", exp: now + 3600, iat: now, sub: c.id, email, role: "authenticated", aal: "aal1", amr: [{ method: "password", timestamp: now }], session_id: sid, is_anonymous: false };
        return send(200, { access_token: signJwt(claims), token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: (() => { const rt = crypto.randomBytes(16).toString("hex"); REFRESH.set(rt, { id: c.id, email, sid }); return rt; })(), user: { id: c.id, aud: "authenticated", role: "authenticated", email, email_confirmed_at: new Date().toISOString(), created_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} } });
      }
      if (req.method === "POST" && req.url.startsWith("/auth/v1/token?grant_type=refresh_token")) {
        const b = JSON.parse(body || "{}"); const r = REFRESH.get(b.refresh_token);
        if (!r) return send(400, { error: "invalid_grant", error_description: "Invalid Refresh Token", code: 400, msg: "Invalid Refresh Token" });
        REFRESH.delete(b.refresh_token); const now = Math.floor(Date.now() / 1000);
        const claims = { aud: "authenticated", exp: now + 3600, iat: now, sub: r.id, email: r.email, role: "authenticated", aal: "aal1", amr: [{ method: "password", timestamp: now }], session_id: r.sid, is_anonymous: false };
        const rt = crypto.randomBytes(16).toString("hex"); REFRESH.set(rt, r);
        return send(200, { access_token: signJwt(claims), token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: rt, user: { id: r.id, aud: "authenticated", role: "authenticated", email: r.email, email_confirmed_at: new Date().toISOString(), created_at: new Date().toISOString() } });
      }
      if (req.method === "GET" && /^\/auth\/v1\/admin\/users\/?(\?|$)/.test(req.url)) {
        const u = new URL("http://x" + req.url); const page = Number(u.searchParams.get("page") || 1), per = Number(u.searchParams.get("per_page") || 50);
        const all = [...USERS.values()]; const slice = all.slice((page - 1) * per, page * per);
        return send(200, { users: slice.map(x => ({ id: x.id, aud: "authenticated", role: "authenticated", email: x.email, phone: x.phone, created_at: new Date().toISOString() })), aud: "authenticated", total: all.length });
      }
      if (req.method === "PUT" && /^\/auth\/v1\/admin\/users\/[0-9a-f-]{36}$/.test(req.url)) {
        const id = req.url.split("/").pop(); const b = JSON.parse(body || "{}"); const cur = USERS.get(id) ?? { id, email: null, phone: null };
        if (b.password !== undefined) { const em = (b.email ?? cur.email ?? (EMAILS.get(id) || {}).email); if (em) CREDS.set(String(em).toLowerCase(), { id, password: b.password }); }
        if (b.phone) { const bp = String(b.phone).split("+").join(""); if (cur.phone) PHONES.delete(cur.phone); PHONES.set(bp, id); cur.phone = bp; }
        if (b.email) { cur.email = b.email; EMAILS.set(id, { email: b.email, confirmed: true }); const old = [...CREDS.entries()].find(([, v]) => v.id === id); if (old && String(old[0]) !== String(b.email).toLowerCase()) { CREDS.set(String(b.email).toLowerCase(), old[1]); CREDS.delete(old[0]); } }
        USERS.set(id, cur); return send(200, { id, email: cur.email, phone: cur.phone });
      }
      if (req.method === "GET" && req.url.split("?")[0] === "/auth/v1/user") {
        const c = verifyJwt((req.headers.authorization || "").replace(/^Bearer /i, ""));
        if (!c) return send(401, { code: 401, msg: "invalid JWT", message: "invalid JWT" });
        return send(200, { id: c.sub, aud: "authenticated", role: "authenticated", email: c.email, email_confirmed_at: new Date().toISOString(), app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
      }
      if (req.method === "POST" && req.url.startsWith("/auth/v1/logout")) { res.writeHead(204); return res.end(); }
      const m = req.url.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/);
      if (m && req.method === "DELETE") { psql(`delete from auth.users where id='${m[1]}'`); return send(200, {}); }
      if (m && req.method === "GET") { const e = EMAILS.get(m[1]); return send(200, e ? { id: m[1], email: e.email, email_confirmed_at: e.confirmed ? new Date().toISOString() : null } : { id: m[1] }); }
      send(404, { message: "auth shim: not implemented " + req.method + " " + req.url });
    } catch (e) { send(500, { message: "auth shim: " + String(e.message).slice(0, 300) }); }
  });
}

http.createServer((req, res) => {
  if (req.url.startsWith("/__fault")) return control(req, res);
  if (req.url.startsWith("/auth/v1/")) return authShim(req, res);
  const url = req.url.replace(/^\/rest\/v1/, "") || "/";
  const fault = takeFault(url);
  if (fault && fault.mode === "drop_request") { req.socket.destroy(); return; }
  const p = http.request({ ...UP, method: req.method, path: url, headers: { ...req.headers, host: `127.0.0.1:${UP.port}` } }, up => {
    if (fault && fault.mode === "drop_response") { up.resume(); up.on("end", () => req.socket.destroy()); return; }
    res.writeHead(up.statusCode, up.headers); up.pipe(res);
  });
  p.on("error", e => { res.writeHead(502); res.end(JSON.stringify({ message: "proxy: " + e.message })); });
  req.pipe(p);
}).listen(LISTEN, "127.0.0.1", () => console.log("s1 live proxy on 127.0.0.1:" + LISTEN));
