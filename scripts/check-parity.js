// Compares the code version two running environments report on /health.
//   node scripts/check-parity.js <developer-api-url> <production-api-url>
// Exit 0 = same git commit. Reads only the public /health endpoint; never touches data.
const [a, b] = process.argv.slice(2);
if (!a || !b) { console.error("Usage: node scripts/check-parity.js <url-A> <url-B>"); process.exit(2); }
async function ver(u) {
  const r = await fetch(u.replace(/\/$/, "") + "/health");
  const j = await r.json();
  return { edition: j.edition, version: j.version };
}
(async () => {
  const [x, y] = await Promise.all([ver(a), ver(b)]);
  console.log("A:", x, "\nB:", y);
  if (!x.version || !y.version || x.version.includes("unknown") || y.version.includes("unknown")) { console.error("Cannot prove parity: a version is missing."); process.exit(2); }
  if (x.version === y.version) { console.log("SAME CODE VERSION"); process.exit(0); }
  console.error("DIFFERENT CODE VERSIONS (expected only while a release is being promoted)"); process.exit(1);
})().catch((e) => { console.error("Parity check failed:", e.message); process.exit(2); });
