#!/usr/bin/env node
// Fails (exit 1) if backend/src starts a promise and drops it: an expression statement, or a `void` expression, whose value is a
// promise that is not awaited, returned, or given a rejection handler. Such a promise that rejects becomes an unhandled rejection,
// which ends the whole process (see src/lib/lifecycle.ts).
//
// Fix a finding by awaiting it, by `.catch(...)`, or, for work that is deliberately not awaited, by
//   runInBackground("task-name", () => thePromise, { critical?: boolean })      (src/lib/backgroundTask.ts)
// A genuinely intentional exception may carry a `floating-ok: <reason>` comment on the same or the previous line.
//
// Uses the project's own TypeScript (type information, so a query builder or custom thenable counts as a promise). No new dependency.
// Run from backend/:  node scripts/check-floating-promises.js   (npm run check:floating)

const path = require("path");
const ts = require(require.resolve("typescript", { paths: [process.cwd(), __dirname] }));

const cfgPath = path.resolve("tsconfig.json");
const cfg = ts.readConfigFile(cfgPath, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, path.dirname(cfgPath));
const norm = (f) => f.split("\\").join("/");
const files = parsed.fileNames.filter((f) => norm(f).includes("/src/"));
const program = ts.createProgram(files, parsed.options);
const checker = program.getTypeChecker();

const isPromiseLike = (t) => !!t && (!!checker.getPropertyOfType(t, "then") || (t.isUnion && t.isUnion() && t.types.some((x) => !!checker.getPropertyOfType(x, "then"))));

// A chain is handled if it ends in .catch(...) or .then(onFulfilled, onRejected) somewhere along the call chain.
function handled(x) {
  while (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression)) {
    const name = x.expression.name.text;
    if (name === "catch" || (name === "then" && x.arguments.length >= 2)) return true;
    x = x.expression.expression;
  }
  return false;
}

const findings = [];
function visit(sf, node) {
  if (ts.isExpressionStatement(node)) {
    let e = node.expression;
    const isAssignment = ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    if (!isAssignment && !ts.isAwaitExpression(e)) {
      const inner = ts.isVoidExpression(e) ? e.expression : e;
      if (!handled(inner) && isPromiseLike(checker.getTypeAtLocation(inner))) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
        const lines = sf.text.split("\n");
        const allowed = /floating-ok:/.test(lines[line] || "") || /floating-ok:/.test(lines[line - 1] || "");
        if (!allowed) findings.push(`${norm(path.relative(process.cwd(), sf.fileName))}:${line + 1}  ${node.getText().replace(/\s+/g, " ").slice(0, 100)}`);
      }
    }
  }
  ts.forEachChild(node, (c) => visit(sf, c));
}

for (const sf of program.getSourceFiles()) {
  if (!sf.isDeclarationFile && norm(sf.fileName).includes("/src/")) visit(sf, sf);
}

if (findings.length) {
  console.error(`Floating promises found (${findings.length}). Await it, add .catch(...), or use runInBackground(...):\n`);
  findings.forEach((f) => console.error("  " + f));
  process.exit(1);
}
console.log("OK: no floating promises in backend/src");
