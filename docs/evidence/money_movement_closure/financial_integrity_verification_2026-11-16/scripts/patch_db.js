// Routes every hard-coded or defaulted test database name through helpers/targetDb.ts. Run once; prints what it changed. Local test files only.
const fs = require("fs"), path = require("path");
const root = process.argv[2];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const skip = new Set(["targetDb.ts", "financialFixtures.ts"]);
const moduleLevel = /^(const (BASE|DB) =|const guardInstalled)/;   // handled separately (reported, not rewritten blindly)
let changedFiles = 0; const report = [];
for (const f of walk(root).filter((x) => x.endsWith(".ts") && !skip.has(path.basename(x)))) {
  let s = fs.readFileSync(f, "utf8"); const orig = s;
  // "-d", "name"   and   "-d", process.env.TEST_DB_NAME ?? "name"   and   "-d", process.env.TEST_POLICY_DB ?? "name"
  s = s.replace(/"-d", ?process\.env\.(?:TEST_DB_NAME|TEST_POLICY_DB) \?\? "([a-z_]+)"/g, '"-d", testDb("$1")');
  s = s.replace(/"-d", ?"([a-z_]+)"/g, '"-d", testDb("$1")');
  if (s !== orig) {
    const rel = path.relative(root, f).replace(/\\/g, "/"); const depth = rel.split("/").length - 1;
    const imp = `import { testDb${/^(const (BASE|DB) =)/m.test(s) ? ", testDbIf" : ""} } from "${depth === 0 ? "./" : "../".repeat(depth)}${rel.startsWith("helpers/") ? "" : "helpers/"}targetDb";\n`;
    if (!/from "[./]*(?:helpers\/)?targetDb"/.test(s)) {
      const idx = s.lastIndexOf("\nimport ");
      const end = s.indexOf("\n", idx + 1);
      s = s.slice(0, end + 1) + imp + s.slice(end + 1);
    }
    fs.writeFileSync(f, s); changedFiles++; report.push(rel);
  }
}
console.log("files changed:", changedFiles); for (const r of report) console.log(" ", r);
