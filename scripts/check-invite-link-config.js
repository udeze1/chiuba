// Offline check that the app's invitation-link configuration is what the product requires. Run in CI (no network, no secrets).
//
//   node scripts/check-invite-link-config.js            errors fail the check; the pending production identifiers are only reported
//   node scripts/check-invite-link-config.js --strict   the pending production identifiers also fail it (use once they exist)
//
// It checks what is in the repository: the production domain https://chiuba.com is declared for iOS Universal Links and Android App
// Links, the Developer Edition inherits it, the app's default link address is exactly that domain, and no wrong spelling of the domain has
// crept into source. It cannot check anything that lives outside the repository (the hosted association files, the backend's environment,
// the stores); scripts/verify-invite-routing.js checks the hosted side after deployment.
const fs = require("fs");
const path = require("path");

const DOMAIN = "chiuba.com";
const WRONG_SPELLINGS = [/\bchiuba\.app\b/i, /\bchuba\.com\b/i];
const SCAN_DIRS = ["src", "backend/src", "website/src"];
const SCAN_FILES = ["app.json", ".env.example", "website/index.html"];
const SCAN_EXT = /\.(ts|tsx|js|jsx|json|html|css|md)$/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (SCAN_EXT.test(e.name)) out.push(p);
  }
  return out;
}

function check(root = path.resolve(__dirname, "..")) {
  const errors = [];
  const warnings = [];
  const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
  const expo = JSON.parse(read("app.json")).expo;

  if (expo.scheme !== "chiuba") errors.push(`app.json: scheme must be "chiuba" (got ${JSON.stringify(expo.scheme)})`);
  if (!(expo.ios?.associatedDomains ?? []).includes(`applinks:${DOMAIN}`)) errors.push(`app.json: ios.associatedDomains must include "applinks:${DOMAIN}"`);

  const filters = expo.android?.intentFilters ?? [];
  const okFilter = filters.some(f =>
    f.action === "VIEW" && f.autoVerify === true &&
    (f.category ?? []).includes("BROWSABLE") && (f.category ?? []).includes("DEFAULT") &&
    (f.data ?? []).some(d => d.scheme === "https" && d.host === DOMAIN && d.pathPrefix === "/invite"));
  if (!okFilter) errors.push(`app.json: android.intentFilters needs a VIEW filter, autoVerify true, BROWSABLE+DEFAULT, for https://${DOMAIN}/invite`);

  // The Developer Edition is what testers install before launch; it must claim the same domain.
  try {
    const prevVariant = process.env.APP_VARIANT;
    process.env.APP_VARIANT = "development";
    delete require.cache[require.resolve(path.join(root, "app.config.js"))];
    const dev = require(path.join(root, "app.config.js"))();
    if (prevVariant === undefined) delete process.env.APP_VARIANT; else process.env.APP_VARIANT = prevVariant;
    if (!(dev.ios?.associatedDomains ?? []).includes(`applinks:${DOMAIN}`)) errors.push("app.config.js: the Developer Edition must inherit the iOS associated domain");
    if (JSON.stringify(dev.android?.intentFilters) !== JSON.stringify(filters)) errors.push("app.config.js: the Developer Edition must inherit the Android intent filters unchanged");
  } catch (e) {
    errors.push(`app.config.js could not be evaluated: ${e.message}`);
  }

  if (!new RegExp(`\\?\\?\\s*"https://${DOMAIN.replace(".", "\\.")}"`).test(read("src/lib/linkConfig.ts"))) errors.push(`src/lib/linkConfig.ts: the default APP_BASE_URL must be exactly "https://${DOMAIN}"`);
  if (!new RegExp(`^EXPO_PUBLIC_APP_BASE_URL=https://${DOMAIN.replace(".", "\\.")}\\s*$`, "m").test(read(".env.example"))) errors.push(`.env.example: EXPO_PUBLIC_APP_BASE_URL must be https://${DOMAIN}`);

  if (!/invitePublicRoutes/.test(read("backend/src/index.ts"))) errors.push("backend/src/index.ts: the public invitation routes are not mounted");

  const files = [...SCAN_FILES.map(f => path.join(root, f)), ...SCAN_DIRS.flatMap(d => walk(path.join(root, d)))].filter(f => fs.existsSync(f));
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    for (const re of WRONG_SPELLINGS) if (re.test(text)) errors.push(`${path.relative(root, f).replace(/\\/g, "/")}: contains a wrong spelling of the domain (${re.source})`);
  }

  // Not an error today: these are decisions that do not exist yet. They are errors with --strict.
  if (!expo.ios?.bundleIdentifier) warnings.push("app.json: no production ios.bundleIdentifier is defined (only the Developer Edition has one). Needed before a production build, App Store listing and production association file.");
  if (!expo.android?.package) warnings.push("app.json: no production android.package is defined (only the Developer Edition has one). Needed before a production build, Play listing and production assetlinks.json.");

  return { errors, warnings };
}

module.exports = { check, DOMAIN };

if (require.main === module) {
  const strict = process.argv.includes("--strict");
  const { errors, warnings } = check();
  warnings.forEach(w => console.log((strict ? "ERROR: " : "pending: ") + w));
  errors.forEach(e => console.error("ERROR: " + e));
  if (errors.length > 0 || (strict && warnings.length > 0)) process.exit(1);
  console.log(`OK: invitation-link configuration is consistent (domain https://${DOMAIN}); ${warnings.length} pending decision(s).`);
}
