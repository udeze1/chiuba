// Browser journey for the Developer Edition: sign in, see the environment strip, run a scenario,
// play a cycle to payout. Run: DEV_ADMIN_PASSWORD=... node e2e/dev-edition.cjs [baseUrl]
const { chromium } = require("playwright");
const base = process.argv[2] ?? "http://127.0.0.1:5173";
const email = process.env.DEV_ADMIN_EMAIL ?? "dev-admin@chiuba.dev";
const password = process.env.DEV_ADMIN_PASSWORD;
(async () => {
  const out = []; const ok = (l, c) => { out.push((c ? "PASS " : "FAIL ") + l); };
  const browser = await chromium.launch(); const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (e) => out.push("PAGEERROR " + e.message));
  await page.goto(base + "/login");
  await page.fill('input[type="email"]', email); await page.fill('input[type="password"]', password); await page.click('button[type="submit"]');
  await page.waitForSelector("text=Command Center", { timeout: 60000 }); ok("admin signs in", true);
  await page.waitForSelector('[data-testid="environment-strip"]', { timeout: 20000 });
  const strip = await page.innerText('[data-testid="environment-strip"]');
  ok("environment strip says DEVELOPER EDITION", /DEVELOPER EDITION/.test(strip)); out.push("  strip: " + strip);
  await page.screenshot({ path: "e2e/shots/dev-1-home.png" });
  await page.click("text=Developer Edition"); await page.waitForSelector("text=Run a scenario", { timeout: 30000 }); ok("Developer Edition page opens", true);
  await page.screenshot({ path: "e2e/shots/dev-2-page.png" });
  const before = await page.locator("tbody tr").count();
  await page.locator("button:has-text('Run')").first().click();
  await page.waitForSelector("text=/done/", { timeout: 300000 }); ok("starter scenario completes", true);
  await page.waitForTimeout(2500);
  const after = await page.locator("tbody tr").count();
  ok("a new simulated group appears in the table", after > before); 
  await page.screenshot({ path: "e2e/shots/dev-3-scenario.png" });
  await page.locator("button:has-text('Play next cycle')").first().click();
  await page.waitForFunction(() => /Cycle [0-9]+: [0-9]+ paid/.test(document.body.innerText), null, { timeout: 400000 }); ok("a cycle was played (contributions, payout)", true);
  out.push("  " + (await page.innerText("body")).match(/Cycle [0-9]+: [0-9]+ paid[^.]*\.[^.]*\.[^.]*\./)[0]);
  await page.screenshot({ path: "e2e/shots/dev-4-cycle.png" });
  await page.locator("text=Economics").first().click(); await page.waitForTimeout(4000);
  ok("group Economics page loads", !(await page.innerText("body")).includes("Something went wrong"));
  await page.screenshot({ path: "e2e/shots/dev-5-economics.png" });
  console.log(out.join("\n")); await browser.close();
})().catch((e) => { console.log("ERROR", e.message); process.exit(1); });
