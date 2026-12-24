// Checks, from the OUTSIDE, that an address is routing invitation links correctly. Run it once the domain is deployed (and again after any
// change to hosting, the backend's environment or the signing keys):
//
//   node scripts/verify-invite-routing.js https://chiuba.com
//
// It only reads. It requests an invitation path with a made-up token (never a real one), the two association files, and checks:
//   - the association files are served directly (no redirect), as JSON, and have the shape Apple and Google require;
//   - an iPhone is redirected straight to an official App Store address, an Android phone straight to Google Play with the token in the
//     Play `referrer`, and any other device to the website home, each with a bare redirect (no body, so no page is ever shown).
// It cannot check that a phone actually opens the app, that the signing fingerprint is the right one, or that the store listing is the real
// one: those need a device and an account (see docs/CHiUBA_REAL_DEVICE_TESTING.md section 7C).
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

async function verify(base, fetchImpl = fetch) {
  const root = base.replace(/\/+$/, "");
  const results = [];
  const rec = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
  const get = (p, ua) => fetchImpl(root + p, { redirect: "manual", headers: ua ? { "user-agent": ua } : {} });
  const token = "verify" + Array.from({ length: 36 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");

  // 1. iOS association file
  try {
    const r = await get("/.well-known/apple-app-site-association");
    const body = r.status === 200 ? await r.json().catch(() => null) : null;
    const ids = body?.applinks?.details?.flatMap(d => d.appIDs ?? []) ?? [];
    const paths = body?.applinks?.details?.flatMap(d => (d.components ?? []).map(c => c["/"])) ?? [];
    rec("apple-app-site-association is served directly (200, no redirect)", r.status === 200, `status ${r.status}`);
    rec("apple-app-site-association is application/json", /application\/json/.test(r.headers.get("content-type") ?? ""), r.headers.get("content-type"));
    rec("apple-app-site-association lists at least one app id (TEAMID.bundle) and opens /invite/*", ids.length > 0 && ids.every(i => /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(i)) && paths.includes("/invite/*"), `${ids.length} app id(s)`);
  } catch (e) { rec("apple-app-site-association reachable", false, e.message); }

  // 2. Android asset links
  try {
    const r = await get("/.well-known/assetlinks.json");
    const body = r.status === 200 ? await r.json().catch(() => null) : null;
    const stmts = Array.isArray(body) ? body : [];
    rec("assetlinks.json is served directly (200, no redirect)", r.status === 200, `status ${r.status}`);
    rec("assetlinks.json is application/json", /application\/json/.test(r.headers.get("content-type") ?? ""), r.headers.get("content-type"));
    rec("assetlinks.json has a package and signing fingerprint(s) in the required form",
      stmts.length > 0 && stmts.every(s => s?.target?.namespace === "android_app" && s.target.package_name && (s.target.sha256_cert_fingerprints ?? []).length > 0 && s.target.sha256_cert_fingerprints.every(f => FINGERPRINT.test(f))),
      `${stmts.length} statement(s)`);
  } catch (e) { rec("assetlinks.json reachable", false, e.message); }

  // 3. The redirect, by device
  const redirect = async (label, ua, test) => {
    try {
      const r = await get(`/invite/${token}`, ua);
      const loc = r.headers.get("location") ?? "";
      const body = await r.text();
      rec(`${label}: a bare redirect (302, no page)`, r.status === 302 && body === "", `status ${r.status}, body ${body.length} bytes`);
      rec(`${label}: ${test.expect}`, test.ok(loc), loc.replace(token, "<token>"));
    } catch (e) { rec(`${label}: reachable`, false, e.message); }
  };
  await redirect("iPhone", IPHONE, { expect: "goes to an official App Store address", ok: l => /^https:\/\/(apps|itunes)\.apple\.com\//.test(l) && !l.includes(token) });
  await redirect("Android", ANDROID, { expect: "goes to Google Play carrying the invitation in the install referrer", ok: l => { try { const u = new URL(l); return u.hostname === "play.google.com" && u.searchParams.get("referrer") === `chiuba_invite=${token}`; } catch { return false; } } });
  await redirect("Desktop", DESKTOP, { expect: "goes to the website home and never carries the token", ok: l => /^https:\/\/[^/]+\/?$/.test(l) && !l.includes(token) });

  return results;
}

module.exports = { verify };

if (require.main === module) {
  const base = process.argv[2];
  if (!base || !/^https:\/\//.test(base)) { console.error("usage: node scripts/verify-invite-routing.js https://chiuba.com"); process.exit(2); }
  verify(base).then(rs => {
    for (const r of rs) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `   [${r.detail}]` : ""}`);
    const failed = rs.filter(r => !r.ok).length;
    console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} of ${rs.length} checks FAILED.`);
    process.exit(failed === 0 ? 0 : 1);
  });
}
