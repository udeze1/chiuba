// Renders the routing rules chiuba.com's host needs so that the invitation link works with no intermediate page.
//
// The website is a static site. Exactly three kinds of path must be answered by the backend instead (see backend/src/routes/invitePublic.ts):
//   /invite/*                                   a device-specific redirect (App Store / Google Play / website home)
//   /.well-known/apple-app-site-association     iOS Universal Links association file
//   /.well-known/assetlinks.json                Android App Links association file
// Everything else stays the website. The backend's public address is NOT recorded in this repository (it does not exist yet), so it is a
// required argument: nothing is guessed or written with a placeholder.
//
//   node scripts/render-hosting-rules.js --host netlify|vercel --backend https://<backend host> [--out <directory>]
//
// Without --out the rules are printed. With --out they are written to <directory>/_redirects (Netlify) or <directory>/vercel.json (Vercel).
// For Vercel the file must sit in the project's root directory (website/) BEFORE the deploy; Vercel does not read it from the build output.
const fs = require("fs");
const path = require("path");

const WELL_KNOWN = ["/.well-known/apple-app-site-association", "/.well-known/assetlinks.json"];

// The backend must be a bare https origin: no credentials, no path, no query, not a local or private address.
function validateBackend(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error(`--backend is not a valid address: ${JSON.stringify(raw)}`); }
  if (u.protocol !== "https:") throw new Error("--backend must be an https address");
  if (u.username || u.password) throw new Error("--backend must not contain credentials");
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) throw new Error("--backend must be a bare origin (no path, query or fragment)");
  const h = u.hostname;
  if (h === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":") || !h.includes(".")) throw new Error("--backend must be a public host name, not localhost or an IP address");
  if (h === "chiuba.com" || h === "www.chiuba.com") throw new Error("--backend must not be the website itself (that would loop)");
  return u.origin;
}

function renderRules({ host, backend }) {
  const origin = validateBackend(backend);
  if (host === "netlify") {
    // "200!" forces the proxy even where a static file of that name might exist.
    return {
      file: "_redirects",
      content: [`/invite/*  ${origin}/invite/:splat  200!`, ...WELL_KNOWN.map(p => `${p}  ${origin}${p}  200!`)].join("\n") + "\n",
    };
  }
  if (host === "vercel") {
    return {
      file: "vercel.json",
      content: JSON.stringify({
        rewrites: [
          { source: "/invite/:path*", destination: `${origin}/invite/:path*` },
          ...WELL_KNOWN.map(p => ({ source: p, destination: `${origin}${p}` })),
        ],
      }, null, 2) + "\n",
    };
  }
  throw new Error(`--host must be "netlify" or "vercel" (got ${JSON.stringify(host)})`);
}

module.exports = { renderRules, validateBackend, WELL_KNOWN };

if (require.main === module) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
  try {
    const { file, content } = renderRules({ host: arg("--host"), backend: arg("--backend") });
    const out = arg("--out");
    if (!out) { console.log(`# ${file}\n${content}`); }
    else { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, file), content); console.log(`wrote ${path.join(out, file)}`); }
  } catch (e) {
    console.error("ERROR: " + e.message);
    process.exit(1);
  }
}
