#!/usr/bin/env node
// Fails (exit 1) if backend/src starts a promise and drops it: (1) a promise statement that is not awaited, returned, assigned or given a
// rejection handler, (2) `void <promise>` anywhere, (3) an async function passed where nothing awaits it (forEach, timers, listeners). Such a promise that rejects becomes an unhandled rejection,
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

// A chain is handled if its OUTERMOST rejection-relevant call is .catch(...) or .then(onFulfilled, onRejected). .finally() passes a
// rejection straight through, so it is looked through; a trailing .then(f) after a .catch can reject again and is NOT handled.
function handled(x) {
  while (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression)) {
    const name = x.expression.name.text;
    if (name === "catch" || (name === "then" && x.arguments.length >= 2)) return true;
    if (name !== "finally") return false;
    x = x.expression.expression;
  }
  return false;
}

const findings = [];
const allowed = (sf, node) => {
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
  const lines = sf.text.split(String.fromCharCode(10));
  return /floating-ok:/.test(lines[line] || "") || /floating-ok:/.test(lines[line - 1] || "");
};
function report(sf, node, why) {
  if (allowed(sf, node)) return;
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
  findings.push(`${norm(path.relative(process.cwd(), sf.fileName))}:${line + 1}  ${why}: ${node.getText().replace(/\s+/g, " ").slice(0, 90)}`);
}

function visit(sf, node) {
  // 1. A promise statement that is not awaited, returned, assigned or given a rejection handler.
  if (ts.isExpressionStatement(node)) {
    const e = node.expression;
    const isAssignment = ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    if (!isAssignment && !ts.isAwaitExpression(e) && !ts.isVoidExpression(e) && !handled(e) && isPromiseLike(checker.getTypeAtLocation(e))) report(sf, node, "dropped promise");
  }
  // 2. `void <promise>` ANYWHERE (statement, arrow body, argument): it hides the promise from the reader, not from the process.
  if (ts.isVoidExpression(node) && !handled(node.expression) && isPromiseLike(checker.getTypeAtLocation(node.expression))) report(sf, node, "void on a promise");
  // 3. An async function handed to something that ignores its result (forEach, timers, event listeners, ...).
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && !ts.isVoidExpression(node.parent)) {
    const ctx = checker.getContextualType(node);
    const sigs = ctx ? checker.getSignaturesOfType(ctx, ts.SignatureKind.Call) : [];
    const voidOnly = sigs.length > 0 && sigs.every((sig) => { const r = checker.getReturnTypeOfSignature(sig); return (r.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0; });
    const own = checker.getSignatureFromDeclaration(node);
    if (voidOnly && own && isPromiseLike(checker.getReturnTypeOfSignature(own))) report(sf, node, "promise-returning callback where nothing awaits it");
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
