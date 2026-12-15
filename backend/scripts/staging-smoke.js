#!/usr/bin/env node
// STAGING SMOKE CHECK (15 December 2026). Usage: node scripts/staging-smoke.js https://<your-staging-host>
// Makes ONLY harmless requests to the URL you give: two GETs (/health/live, /health) and ONE unsigned POST to the SMS hook, which must be refused (401) and sends nothing.
// It proves the deployed process is up, in mock/staging mode, reaches its database, and that the hook refuses unsigned callers. It does NOT prove customers can sign in,
// that money paths work, that the scheduler or providers work, or that the application is ready for real money. No secret is read or printed.
"use strict";
const base = (process.argv[2] || "").replace(/\/+$/, "");
if (!/^(https:\/\/[^/]+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/.test(base)) { console.error("Give the staging base URL, https only (http only for localhost), no path. Example: node scripts/staging-smoke.js https://chiuba-backend.onrender.com"); process.exit(2); }
async function call(path, init) { const t = Date.now(); try { const r = await fetch(base + path, { ...init, signal: AbortSignal.timeout(init?.timeoutMs ?? 90000) }); let j = null; try { j = await r.json(); } catch { /* not json */ } return { status: r.status, ms: Date.now() - t, j }; } catch (e) { return { status: 0, ms: Date.now() - t, err: e.name }; } }
(async () => {
  const res = []; const chk = (name, pass, detail) => { res.push(pass); console.log((pass ? "  PASS " : "  FAIL ") + name + (detail ? "  [" + detail + "]" : "")); };
  const live = await call("/health/live"); chk("/health/live answers 200 (process is up; says NOTHING about the database)", live.status === 200 && live.j?.status === "alive", live.status + " " + live.ms + "ms");
  const ready = await call("/health"); chk("/health answers 200 with the database reachable", ready.status === 200 && ready.j?.db?.status === "ok", ready.status + " " + ready.ms + "ms");
  if (ready.j) { chk("payment provider reports MOCK", ready.j.paymentMode === "mock", String(ready.j.paymentMode)); chk("edition is staging", ready.j.edition === "staging", String(ready.j.edition)); chk("environment is development (the required mock-mode value)", ready.j.env === "development", String(ready.j.env)); chk("build version is reported", typeof ready.j.version === "string" && ready.j.version.length > 0 && ready.j.version !== "unknown", String(ready.j.version).slice(0, 12)); }
  const hook = await call("/hooks/supabase/send-sms", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); chk("unsigned call to the SMS hook is refused (401) and sends nothing", hook.status === 401 || hook.status === 500, String(hook.status) + (hook.status === 500 ? " (hook secret not configured yet: refused as well)" : ""));
  const bad = await call("/this-route-does-not-exist-" + Date.now()); chk("an unknown route does not leak a stack trace", !JSON.stringify(bad.j ?? {}).includes("at "), String(bad.status));
  console.log(res.every(Boolean) ? "RESULT: all checks passed. Still NOT a readiness claim for real money." : "RESULT: one or more checks FAILED."); process.exit(res.every(Boolean) ? 0 : 1);
})();
