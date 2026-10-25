const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const dir = (process.env.E2E_DIR ?? process.cwd());
const admins = JSON.parse(fs.readFileSync(dir + "/admins.json", "utf8"));
const who = process.argv[2] === "limited" ? admins.limited : admins.super;
const BASE = "http://localhost:4173";
fs.mkdirSync(dir + "/shots", { recursive: true });

const BAD = [/Request failed/i, /Could not load/i, /Failed to /i, /Something went wrong/i, /undefined/, /NaN/, /\[object Object\]/];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
  page.on("pageerror", (e) => consoleErrors.push("PAGEERROR " + String(e).slice(0, 200)));

  await page.goto(BASE + "/login");
  await page.fill('input[type="email"]', who.email);
  await page.fill('input[type="password"]', who.password);
  await page.click('button[type="submit"]');
  await page.waitForSelector("text=Command Center", { timeout: 60000 });

  const results = [];
  async function visit(label, url, expect, opts = {}) {
    consoleErrors.length = 0;
    try {
      if (url) await page.goto(BASE + url);
      await page.waitForLoadState("networkidle", { timeout: 60000 });
      await page.waitForTimeout(opts.wait ?? 800);
      for (const e of [].concat(expect)) await page.waitForSelector(`text=${e}`, { timeout: 30000 });
      const text = await page.innerText("body");
      const bad = BAD.filter((r) => r.test(text)).map(String);
      if (opts.shot) await page.screenshot({ path: `${dir}/shots/${opts.shot}.png`, fullPage: true });
      results.push({ label, ok: bad.length === 0 && consoleErrors.length === 0, bad, consoleErrors: [...consoleErrors] });
    } catch (e) {
      if (opts.shot) await page.screenshot({ path: `${dir}/shots/${opts.shot}-FAIL.png`, fullPage: true }).catch(() => {});
      results.push({ label, ok: false, error: String(e).slice(0, 300), consoleErrors: [...consoleErrors] });
    }
  }

  await visit("Overview / Command Center", null, ["Command Center", "Needs attention now", "System Health"], { shot: "01-overview", wait: 2500 });
  await visit("Transactions search", "/money/transactions?type=contribution&status=success", ["Transactions", "Search"], { shot: "02-transactions" });
  // open the first transaction
  try { await page.click("text=Open →"); await page.waitForSelector("text=Ledger entries (where the money moved)", { timeout: 30000 }); await page.waitForLoadState("networkidle"); await page.screenshot({ path: dir + "/shots/03-tx-detail.png", fullPage: true }); results.push({ label: "Transaction detail", ok: true }); }
  catch (e) { results.push({ label: "Transaction detail", ok: false, error: String(e).slice(0, 200) }); }
  // account ledger via first ledger link
  try { await page.click("a[href*=\"/money/accounts/\"] >> nth=0"); await page.waitForSelector("text=Verify hash chain", { timeout: 30000 }); await page.click("text=Verify hash chain"); await page.waitForSelector("text=/Hash chain verified|HASH CHAIN BROKEN/", { timeout: 60000 }); await page.screenshot({ path: dir + "/shots/04-ledger.png", fullPage: true }); results.push({ label: "Account ledger + chain verify", ok: true }); }
  catch (e) { results.push({ label: "Account ledger + chain verify", ok: false, error: String(e).slice(0, 200) }); }
  await visit("Suspense", "/money/suspense", ["Suspense"], { shot: "05-suspense" });
  await visit("Approvals", "/money/approvals", ["Approvals", "second admin"], { shot: "06-approvals" });
  await visit("Platform accounts", "/money/settlement", ["Platform accounts", "Settlement batches"], { shot: "07-platform" });
  await visit("Reconciliation: mismatches", "/reconciliation", ["Reconciliation & treasury", "External check NOT AVAILABLE"], { shot: "08-recon" });
  try { await page.click("text=Treasury >> nth=-1"); await page.waitForTimeout(500); await page.screenshot({ path: dir + "/shots/09-treasury.png", fullPage: true }); results.push({ label: "Treasury tab", ok: !/Failed|Could not load/.test(await page.innerText("body")) }); } catch (e) { results.push({ label: "Treasury tab", ok: false, error: String(e).slice(0, 200) }); }
  for (const [t, label] of [["kyc", "KYC"], ["aml", "AML"], ["str", "STR"], ["fraud", "Fraud"], ["disputes", "Disputes"], ["flags", "Risk flags"]]) await visit(`Risk: ${label}`, `/risk/${t}`, ["Risk, compliance & KYC"], { shot: `10-risk-${t}` });
  await visit("People search", "/people", ["People", "Search"], { shot: "11-people" });
  try { await page.click("text=Open →"); await page.waitForSelector("text=Financial Identity", { timeout: 30000 }); await page.waitForLoadState("networkidle"); await page.click("text=Trust >> nth=-1"); await page.waitForTimeout(500); await page.screenshot({ path: dir + "/shots/12-person.png", fullPage: true }); results.push({ label: "Person detail", ok: !/Failed|Could not load/.test(await page.innerText("body")) }); } catch (e) { results.push({ label: "Person detail", ok: false, error: String(e).slice(0, 200) }); }
  await visit("System health", "/system/health", ["System Events"], { shot: "13-health" });
  await visit("Payment provider", "/system/provider", ["Payment provider", "MOCK MODE"], { shot: "14-provider" });
  await visit("Scheduled jobs", "/system/jobs", ["Scheduled jobs"], { shot: "15-jobs", wait: 1500 });
  await visit("Audit trail", "/system/audit", ["Audit trail"], { shot: "16-audit" });
  await visit("Business overview", "/business", ["Business", "Are we growing?"], { shot: "20-business", wait: 3000 });
  for (const c of ["growth", "groups", "engagement", "money", "revenue", "unit-economics", "quality", "risk", "acquisition", "company"]) await visit(`Business: ${c}`, `/business/${c}`, ["Business"], { shot: `21-business-${c}`, wait: 2500 });
  try { const tok = await page.evaluate(() => localStorage.getItem("chiuba_ops_token")); const gid = (await (await fetch("http://localhost:3300/admin/groups?limit=1", { headers: { Authorization: "Bearer " + tok } })).json()).groups?.[0]?.id ?? (await (await fetch("http://localhost:3300/admin/groups?limit=1", { headers: { Authorization: "Bearer " + tok } })).json()).data?.[0]?.id; await page.goto(BASE + "/business/groups/" + gid); await page.waitForSelector("text=Profitability", { timeout: 30000 }); await page.waitForLoadState("networkidle"); await page.screenshot({ path: dir + "/shots/22-group-economics.png", fullPage: true }); results.push({ label: "Group economics drill-down", ok: true }); }
  catch (e) { await page.screenshot({ path: dir + "/shots/22-group-economics-FAIL.png", fullPage: true }).catch(() => {}); results.push({ label: "Group economics drill-down", ok: false, error: String(e).slice(0, 200) }); }
  await visit("Business inputs", "/business/inputs", ["Business inputs", "Company finances"], { shot: "23-inputs" });
  await visit("Groups (existing)", "/groups", ["Group"], { shot: "30-groups" });
  await visit("Tickets (existing)", "/support/tickets", ["Ticket"], { shot: "31-tickets" });
  await visit("Maintenance (existing)", "/system/maintenance", ["Maintenance"], { shot: "32-maintenance" });
  await visit("AI findings (existing)", "/ai-findings", ["AI"], { shot: "33-ai" });

  fs.writeFileSync(dir + "/results-" + (process.argv[2] ?? "super") + ".json", JSON.stringify(results, null, 2));
  for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.label, r.ok ? "" : JSON.stringify({ bad: r.bad, error: r.error, consoleErrors: r.consoleErrors }));
  await browser.close();
})().catch((e) => { console.error("script crashed", e); process.exit(1); });
