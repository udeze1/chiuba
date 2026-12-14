const { chromium } = require("playwright");
const crypto = require("crypto"), fs = require("fs");
const dir = (process.env.E2E_DIR ?? process.cwd());
const who = JSON.parse(fs.readFileSync(dir + "/admins.json", "utf8")).limited;
function b32(s){const a="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";let bits="";for(const c of s.replace(/=+$/,"").toUpperCase())bits+=a.indexOf(c).toString(2).padStart(5,"0");const b=[];for(let i=0;i+8<=bits.length;i+=8)b.push(parseInt(bits.slice(i,i+8),2));return Buffer.from(b);}
function totp(sec,t=Date.now()){const buf=Buffer.alloc(8);buf.writeBigUInt64BE(BigInt(Math.floor(t/30000)));const h=crypto.createHmac("sha1",b32(sec)).update(buf).digest();const o=h[h.length-1]&15;return String((((h[o]&127)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3])%1000000).padStart(6,"0");}
(async()=>{
  const browser = await chromium.launch(); const out=[]; const ok=(l,c)=>{out.push((c?"PASS ":"FAIL ")+l);};
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await page.goto("http://localhost:4173/login");
  await page.fill('input[type="email"]', who.email); await page.fill('input[type="password"]', who.password); await page.click('button[type="submit"]');
  await page.waitForSelector("text=Set up two-step verification", { timeout: 60000 }); ok("first sign-in is sent to MFA set-up, not the dashboard", true);
  await page.waitForSelector('img[alt="Authenticator QR code"]', { timeout: 30000 }); ok("QR code is shown", true);
  await page.screenshot({ path: dir + "/shots/40-mfa-enroll.png" });
  const secret = (await page.innerText("text=Cannot scan?")).split("key:")[1].trim();
  await page.fill('input[aria-label="6-digit code"]', "000000"); await page.click("text=Verify and continue");
  await page.waitForSelector("text=/not accepted|invalid|Invalid|failed/i", { timeout: 30000 }); ok("a wrong code is refused", true);
  let code = totp(secret); await page.fill('input[aria-label="6-digit code"]', code); await page.click("text=Verify and continue");
  try { await page.waitForSelector("text=Command Center", { timeout: 20000 }); } catch { code = totp(secret, Date.now()+30000); await page.fill('input[aria-label="6-digit code"]', code); await page.click("text=Verify and continue"); await page.waitForSelector("text=Command Center", { timeout: 30000 }); }
  ok("correct code opens the dashboard", true);
  await page.goto("http://localhost:4173/money/approvals"); await page.waitForSelector("text=Approvals"); ok("admin pages load after MFA", !(await page.innerText("body")).includes("Multi-factor"));
  // sign out and in again: only the code is asked
  await page.click("text=Sign out"); await page.waitForSelector('input[type="email"]');
  await page.fill('input[type="email"]', who.email); await page.fill('input[type="password"]', who.password); await page.click('button[type="submit"]');
  await page.waitForSelector("text=Two-step verification", { timeout: 60000 });
  ok("second sign-in asks only for the code (no QR)", (await page.locator('img[alt="Authenticator QR code"]').count()) === 0);
  // a stored password-only token is refused and sent back to sign-in
  const ctx2 = await browser.newContext(); const p2 = await ctx2.newPage();
  await p2.goto("http://localhost:4173/login"); await p2.fill('input[type="email"]', who.email); await p2.fill('input[type="password"]', who.password); await p2.click('button[type="submit"]'); await p2.waitForSelector("text=Two-step verification", { timeout: 60000 });
  await p2.goto("http://localhost:4173/money/approvals"); await p2.waitForURL("**/login", { timeout: 30000 }); ok("an aal1 session cannot open admin pages", true);
  console.log(out.join("\n")); await browser.close();
})().catch(e=>{console.error("crash",String(e).slice(0,400));process.exit(1);});
