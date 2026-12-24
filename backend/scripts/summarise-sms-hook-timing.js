#!/usr/bin/env node
// SUMMARISE SMS HOOK TIMING (16 December 2026, revised after review finding 3). Usage: node scripts/summarise-sms-hook-timing.js <saved-log-file>   (or pipe the log into it)
// OFFLINE and READ-ONLY: it reads "[SMS_HOOK_TIMING] {json}" lines (see lib/supabaseSmsHook.ts) and prints, PER GROUP, counts, P50/P95/P99/max, cold versus warm, and how often a step ran out of time.
// Records are NEVER pooled across groups. A group is a ledger type plus the mock flag: "postgres" (the shared ledger), "memory" (per-process), "injected", "unconfigured", or "none" (early failures that never reached a ledger).
//   * Only "postgres" groups produce claim / mark / finish percentiles: those are the only records that measure shared-ledger RPC time.
//   * "memory", "injected", "unconfigured" and "none" groups show handler-level figures only, labelled as NOT database timings; their ledger-step figures are not printed, so they cannot be mistaken for RPC latency.
//   * Records from a MOCK run show no provider percentiles (the mock provider only sleeps; it is not Termii).
// It makes no network call and reads no secret; the lines contain no secret. It does NOT prove anything about Supabase-to-Render network time or a cold start before the handler runs.
"use strict";
const fs = require("fs");
const TAG = "[SMS_HOOK_TIMING] ";
const LEDGERS = ["postgres", "memory", "injected", "unconfigured"];
function pct(sorted, p) { if (!sorted.length) return null; return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]; }
function stats(values) { const s = values.filter(v => typeof v === "number" && Number.isFinite(v) && v >= 0).sort((a, b) => a - b); return { n: s.length, p50: pct(s, 50), p95: pct(s, 95), p99: pct(s, 99), max: s.length ? s[s.length - 1] : null }; }
function parse(text) { const out = []; let bad = 0; for (const line of String(text).split(/\r?\n/)) { const i = line.indexOf(TAG); if (i < 0) continue; try { const j = JSON.parse(line.slice(i + TAG.length)); if (j && typeof j === "object" && !Array.isArray(j) && j.v === 1) out.push(j); else bad++; } catch { bad++; } } return { rows: out, bad }; }
const isCold = (r) => r.n === 1 || (typeof r.up === "number" && r.up < 120);   // the first request of a process, or a process younger than two minutes
/** The ledger type of a record. A record with no ledger field never reached a ledger step (an early failure); an unexpected value is kept apart, never merged into a known group. */
function ledgerOf(r) { if (r.ledger === undefined || r.ledger === null) return "none"; return LEDGERS.includes(r.ledger) ? r.ledger : "unrecognised"; }
function groupKey(r) { return ledgerOf(r) + "|" + (r.mock === true ? "mock" : r.mock === false ? "live" : "mock-unknown"); }
const pick = { totalMs: (r) => r.totalMs, signatureMs: (r) => r.signatureMs, claim: (r) => r.claim && r.claim.ms, mark: (r) => r.mark && r.mark.ms, provider: (r) => r.provider && r.provider.ms, finish: (r) => r.finish && r.finish.ms };
function describeGroup(key, rows) {
  const [ledger, mode] = key.split("|"); const rpc = ledger === "postgres"; const mockProvider = mode !== "live";
  const d = { key, ledger, mode, requests: rows.length, sharedLedgerRpc: rpc, statuses: {}, paths: {}, atCap: { claim: 0, mark: 0, provider: 0, finish: 0 }, timings: { cold: {}, warm: {}, all: {} } };
  for (const r of rows) { const st = String(r.status), pa = String(r.path); d.statuses[st] = (d.statuses[st] || 0) + 1; d.paths[pa] = (d.paths[pa] || 0) + 1; for (const k of ["claim", "mark", "provider", "finish"]) if (r[k] && typeof r[k] === "object" && r[k].atCap === true) d.atCap[k]++; }
  const names = ["totalMs", "signatureMs"].concat(rpc ? ["claim", "mark", "finish"] : []).concat(mockProvider ? [] : ["provider"]);
  const sets = { all: rows, cold: rows.filter(isCold), warm: rows.filter(r => !isCold(r)) };
  for (const [g, rs] of Object.entries(sets)) { d.timings[g].requests = rs.length; for (const n of names) d.timings[g][n] = stats(rs.map(pick[n])); }
  d.suppressed = []; if (!rpc) d.suppressed.push("claim/mark/finish (not database timings)"); if (mockProvider) d.suppressed.push("provider (mock or unknown mode: not Termii)");
  return d;
}
function summarise(rows) {
  const by = new Map(); for (const r of rows) { const k = groupKey(r); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const groups = [...by.entries()].map(([k, rs]) => describeGroup(k, rs)).sort((a, b) => (b.sharedLedgerRpc - a.sharedLedgerRpc) || (b.requests - a.requests));
  const sharedRows = rows.filter(r => ledgerOf(r) === "postgres").length;
  return { requests: rows.length, sharedLedgerRecords: sharedRows, otherRecords: rows.length - sharedRows, groups };
}
const fmt = (s) => s && s.n ? `n=${String(s.n).padStart(4)}  p50=${s.p50}  p95=${s.p95}  p99=${s.p99}  max=${s.max} ms` : "n=   0  (no samples)";
function render(res, bad) {
  const L = []; L.push(`SMS hook timing summary: ${res.requests} record(s)${bad ? `, ${bad} unreadable line(s) skipped` : ""}`);
  L.push(`Composition: ${res.groups.map(g => `${g.ledger}/${g.mode}=${g.requests}`).join(", ") || "none"}`);
  if (!res.sharedLedgerRecords) L.push("NO PostgreSQL-ledger records: no shared-ledger RPC performance can be reported from this input. Nothing below is a database measurement.");
  else L.push(`${res.sharedLedgerRecords} PostgreSQL-ledger record(s) feed the shared-ledger statistics; the ${res.otherRecords} other record(s) are reported separately and never mixed in.`);
  for (const g of res.groups) {
    L.push(`\n=== ${g.ledger} ledger, ${g.mode === "live" ? "LIVE provider path" : g.mode === "mock" ? "MOCK mode (nothing sent)" : "mock flag missing"}: ${g.requests} record(s) ${g.sharedLedgerRpc ? "[SHARED-LEDGER RPC STATISTICS]" : "[NOT shared-ledger RPC performance]"}`);
    L.push("  answers: " + JSON.stringify(g.statuses) + "   paths: " + JSON.stringify(g.paths)); L.push("  steps at their time cap (probable timeouts): " + JSON.stringify(g.atCap));
    for (const part of ["all", "cold", "warm"]) { L.push(`  [${part}] ${g.timings[part].requests} record(s)`); for (const [name, s] of Object.entries(g.timings[part])) { if (name === "requests") continue; L.push(`    ${name.padEnd(12)} ${fmt(s)}`); } }
    if (g.suppressed.length) L.push("  not shown: " + g.suppressed.join("; "));
  }
  L.push("\nReading guide: totalMs is the HANDLER only. It excludes Supabase-to-Render network time, Render's own queueing and any cold start before the handler runs, so it does not prove the 5-second Supabase deadline is met. /health's db.latencyMs is a plain read and is not a ledger call. Percentiles from a few dozen records are indicative only; claim and mark and finish are separate calls, not a sum.");
  return L.join("\n");
}
module.exports = { parse, summarise, render, stats, pct, isCold, ledgerOf, groupKey };
if (require.main === module) {
  const file = process.argv[2]; const text = file ? fs.readFileSync(file, "utf8") : fs.readFileSync(0, "utf8"); const { rows, bad } = parse(text);
  if (!rows.length) { console.log("No [SMS_HOOK_TIMING] lines found."); process.exit(1); } console.log(render(summarise(rows), bad));
}
