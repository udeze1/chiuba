// Day 36: schema delta between two fingerprint captures (and the function lists). Pure file comparison.
const fs = require("fs"); const [, , dir, beforeF, afterF, fnBefore, fnAfter] = process.argv;
const load = f => new Map(fs.readFileSync(dir + "/" + f, "utf8").split(/\r?\n/).filter(Boolean).map(l => { const p = l.split("~~~"); return [p[0] + "|" + p[1], p[2]]; }));
const b = load(beforeF), a = load(afterF);
const added = [...a.keys()].filter(k => !b.has(k)), removed = [...b.keys()].filter(k => !a.has(k)), changed = [...b.keys()].filter(k => a.has(k) && a.get(k) !== b.get(k));
console.log(`catalog fingerprint: before=${b.size} after=${a.size} ADDED=${added.length} REMOVED=${removed.length} CHANGED=${changed.length}`);
added.forEach(k => console.log("  ADDED   " + k.slice(0, 150))); removed.forEach(k => console.log("  REMOVED " + k.slice(0, 150))); changed.forEach(k => console.log("  CHANGED " + k.slice(0, 150)));
const fl = f => new Map(fs.readFileSync(dir + "/" + f, "utf8").split(/\r?\n/).filter(Boolean).map(l => { const p = l.split("|"); return [p[0], l]; }));
const fb = fl(fnBefore), fa = fl(fnAfter); const fAdded = [...fa.keys()].filter(k => !fb.has(k)), fRemoved = [...fb.keys()].filter(k => !fa.has(k)), fChanged = [...fb.keys()].filter(k => fa.has(k) && fa.get(k) !== fb.get(k));
console.log(`public functions (body md5 + owner + SECURITY DEFINER + config + ACL): before=${fb.size} after=${fa.size} ADDED=${fAdded.length} REMOVED=${fRemoved.length} CHANGED=${fChanged.length}`);
fAdded.forEach(k => console.log("  ADDED   " + k)); fRemoved.forEach(k => console.log("  REMOVED " + k)); fChanged.forEach(k => console.log("  CHANGED " + k));
process.exit(removed.length || changed.length || fRemoved.length || fChanged.length ? 1 : 0);
