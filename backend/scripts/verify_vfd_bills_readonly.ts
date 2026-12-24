/**
 * CHiUBA — VFD Bills DEV, STEP 0 read-only probes.
 *
 * Makes ONLY HTTP GET requests to VFD's Bills DEV API: categories, billers,
 * biller items, customer validation, and transaction status for ids that do
 * not exist. It NEVER calls POST /pay, so no payment is initiated and no money
 * can move. It refuses to run against anything but the DEV host. It uses
 * getAccessToken() directly and does not touch VFD_MOCK_MODE or any app code.
 *
 * The access token is never printed. Raw responses are written to the file
 * given as argv[2] (default: none) so they can be reviewed afterwards.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_bills_readonly.ts <out.json>
 */

import path from "path";
import fs from "fs";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { getAccessToken } from "../src/lib/payments/vfdHttpClient";

const BILLS_PATH = "/vtech-bills/api/v2/billspaymentstore";
const log: Record<string, unknown>[] = [];

// The ONLY network helper in this file. GET only, DEV host only.
async function get(label: string, endpoint: string, query: Record<string, string> = {}) {
  const base = process.env.VFD_BASE_URL ?? "";
  if (!/^https:\/\/api-devapps\.vfdbank\.systems\/?$/.test(base)) {
    throw new Error(`Refusing to run: VFD_BASE_URL is not the DEV host (${base.replace(/\/\/.*@/, "//")})`);
  }
  const url = new URL(`${base.replace(/\/$/, "")}${BILLS_PATH}${endpoint}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const started = Date.now();
  let http = 0;
  let body: unknown = null;
  let error: string | null = null;
  try {
    const res = await fetch(url, { method: "GET", headers: { AccessToken: await getAccessToken(), Accept: "application/json" } });
    http = res.status;
    const text = await res.text();
    try { body = JSON.parse(text); } catch { body = { nonJson: text.slice(0, 300) }; }
  } catch (e) {
    error = (e as Error).message;
  }
  const entry = { label, endpoint, query, http, ms: Date.now() - started, error, body };
  log.push(entry);
  return entry;
}

const s = (v: unknown) => JSON.stringify(v);
const code = (b: any) => (b && typeof b === "object" ? b.status ?? b.responseCode ?? "?" : "?");

// Shapes only: field names, and short non-personal values. Personal names and
// addresses are masked so this output can be pasted without exposing anyone.
function mask(v: unknown, key = ""): unknown {
  if (Array.isArray(v)) return v.map((x) => mask(x, key));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x, k)]));
  if (typeof v === "string" && /name|address|tariff/i.test(key)) return `<${v.length} chars>`;
  return v;
}

async function main() {
  console.log("=== VFD Bills DEV, Step 0: read-only probes (GET only, no /pay) ===\n");

  // 1. Categories
  const cats = await get("categories", "/billercategory");
  console.log(`1. /billercategory -> HTTP ${cats.http}, status ${code(cats.body)}`);
  const catData = (cats.body as any)?.data;
  const catNames: string[] = Array.isArray(catData) ? catData.map((c: any) => (typeof c === "string" ? c : c.category ?? c.name ?? c.categoryName ?? s(c))) : [];
  console.log(`   categories (${catNames.length}): ${catNames.join(" | ")}`);

  // 2. Biller list: with and without a category filter
  const all = await get("billerlist (no category)", "/billerlist");
  const allData = (all.body as any)?.data;
  const allList: any[] = Array.isArray(allData) ? allData : Array.isArray(allData?.billers) ? allData.billers : [];
  console.log(`2. /billerlist (no category) -> HTTP ${all.http}, status ${code(all.body)}, ${allList.length} billers`);
  const perCategory: Record<string, number> = {};
  for (const c of catNames) {
    const r = await get(`billerlist ${c}`, "/billerlist", { categoryName: c });
    const d = (r.body as any)?.data;
    const l: any[] = Array.isArray(d) ? d : Array.isArray(d?.billers) ? d.billers : [];
    perCategory[c] = l.length;
    console.log(`   category "${c}" -> HTTP ${r.http}, status ${code(r.body)}, ${l.length} billers`);
  }

  // 3. Items for billers of interest, using the exact division/product from the list row
  const wanted = ["glong", "GLO_VBANK_DATA", "mtnng", "dstv", "dstvshowmax", "EEDC", "AEDC", "BET9JA", "MTN_NIGERIA", "MTN_NIGERIA_DATA", "AIRTEL_VBANK_DATA", "AIRTEL_VBANK", "9mobile"];
  const items: Record<string, any[]> = {};
  console.log("\n3. /billerItems for billers of interest");
  for (const id of wanted) {
    const row = allList.find((b) => String(b.id) === id);
    if (!row) { console.log(`   ${id}: not in the biller list`); continue; }
    const r = await get(`billerItems ${id}`, "/billerItems", { billerId: String(row.id), divisionId: String(row.division), productId: String(row.product) });
    const d = (r.body as any)?.data;
    const l: any[] = Array.isArray(d) ? d : Array.isArray(d?.paymentitems) ? d.paymentitems : Array.isArray(d?.items) ? d.items : [];
    items[id] = l;
    console.log(`   ${id} (div ${row.division}, product ${row.product}) -> HTTP ${r.http}, status ${code(r.body)}, ${l.length} items${l[0] ? `, first: ${s(l[0])}` : ""}`);
  }

  // 4. Customer validation
  console.log("\n4. /customervalidate");
  const enuguItem = items["EEDC"]?.[0]?.paymentCode;
  const eedc = allList.find((b) => String(b.id) === "EEDC");
  if (enuguItem && eedc) {
    const bad = await get("validate invalid meter", "/customervalidate", { divisionId: String(eedc.division), paymentItem: String(enuguItem), customerId: "00000000000", billerId: "EEDC" });
    console.log(`   invalid meter 00000000000 -> HTTP ${bad.http}, status ${code(bad.body)}, body: ${s(mask(bad.body))}`);
    const sample = await get("validate VFD sample meter", "/customervalidate", { divisionId: String(eedc.division), paymentItem: String(enuguItem), customerId: "0201001949373", billerId: "EEDC" });
    console.log(`   VFD sample meter on EEDC (expected not to match an Enugu meter) -> HTTP ${sample.http}, status ${code(sample.body)}, body: ${s(mask(sample.body))}`);
  } else {
    console.log("   skipped: no EEDC item available to validate against");
  }
  const aedc = allList.find((b) => String(b.id) === "AEDC");
  const aedcItem = items["AEDC"]?.[0]?.paymentCode;
  if (aedc && aedcItem) {
    const sample2 = await get("validate VFD sample meter on AEDC", "/customervalidate", { divisionId: String(aedc.division), paymentItem: String(aedcItem), customerId: "0201001949373", billerId: "AEDC" });
    console.log(`   VFD sample meter on AEDC -> HTTP ${sample2.http}, status ${code(sample2.body)}, body: ${s(mask(sample2.body))}`);
  }

  // 5. Transaction status for ids that never existed
  console.log("\n5. /transactionStatus for ids that do not exist");
  const ghost = await get("status unknown id", "/transactionStatus", { transactionId: `chiuba-probe-nonexistent-${Date.now()}` });
  console.log(`   unknown id -> HTTP ${ghost.http}, body: ${s(ghost.body)}`);
  const empty = await get("status empty id", "/transactionStatus", { transactionId: "" });
  console.log(`   empty id -> HTTP ${empty.http}, body: ${s(empty.body)}`);

  const out = process.argv[2];
  if (out) {
    fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), host: "api-devapps.vfdbank.systems", perCategory, calls: log }, null, 2));
    console.log(`\nRaw responses written to ${out}`);
  }
  console.log(`\nTotal requests: ${log.length}, all GET. No payment was initiated.`);
}

main().catch((e) => { console.error("Probe crashed:", (e as Error).message); process.exitCode = 1; });
