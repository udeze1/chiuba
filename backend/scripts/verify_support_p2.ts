import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Support P2, technical verification (NOT real-device verification).
 *   R-014 chargeback list pagination: boundaries, empty/last page, clamping,
 *   filter totals, and backward compatibility of the response shape.
 * Needs the backend on :3000.  Run: npx ts-node --transpile-only scripts/verify_support_p2.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";

const API = "http://localhost:3000";
const ORG_ID = process.env.CHIUBA_ORG_ID!;
let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}

async function main() {
  console.log("CHiUBA — Support P2 verification\n================================");
  const email = `p2-agent-${Date.now()}@chiuba-supportp2-verify.test`;
  const password = `Verify!${Date.now()}`;
  const { data: created } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: signIn } = await authClient.auth.signInWithPassword({ email, password });
  const token = signIn.session!.access_token;
  const { data: role } = await supabase.from("admin_roles").select("id").eq("name", "support_admin").eq("org_id", ORG_ID).single();
  await supabase.from("admin_users").insert({ org_id: ORG_ID, user_id: created.user!.id, role_id: role!.id, is_active: true });

  const get = async (qs: string) => {
    const res = await fetch(`${API}/support/admin/chargebacks${qs}`, { headers: { Authorization: `Bearer ${token}` } });
    return { status: res.status, data: await res.json() as any };
  };

  const { data: all } = await supabase.from("chargeback_cases").select("id, status").eq("org_id", ORG_ID)
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  const allIds = (all ?? []).map(r => r.id);
  const total = allIds.length;
  console.log(`  (${total} chargeback cases in the dev database)`);
  check("there are enough cases to exercise paging", total >= 4, total);

  const def = await get("");
  check("default call still returns the old fields (success, count, chargebacks)", def.status === 200 && def.data.success === true && Array.isArray(def.data.chargebacks) && def.data.count === total, { status: def.status, count: def.data.count, total });
  check("default call adds total/page/limit/hasMore (limit 50)", def.data.total === total && def.data.page === 1 && def.data.limit === 50 && typeof def.data.hasMore === "boolean");

  // Walk every page with limit 3 and compare with the full ordered list.
  const seen: string[] = [];
  let page = 1, hasMore = true, guard = 0;
  while (hasMore && guard++ < 100) {
    const r = await get(`?limit=3&page=${page}`);
    seen.push(...r.data.chargebacks.map((c: { id: string }) => c.id));
    check(`page ${page}: at most 3 rows`, r.data.chargebacks.length <= 3 && r.data.chargebacks.length >= 1);
    hasMore = r.data.hasMore; page++;
  }
  check("walking all pages returns every case exactly once, in order (no gaps, no duplicates)", JSON.stringify(seen) === JSON.stringify(allIds), { seen: seen.length, total });
  check("hasMore was false exactly on the last page", page - 1 === Math.ceil(total / 3), { pages: page - 1, expected: Math.ceil(total / 3) });

  const beyond = await get(`?limit=3&page=${Math.ceil(total / 3) + 5}`);
  check("a page beyond the last returns an empty list, hasMore:false, same total", beyond.status === 200 && beyond.data.chargebacks.length === 0 && beyond.data.hasMore === false && beyond.data.total === total, beyond.data);

  const exact = await get(`?limit=${total}`);
  check("limit == total: one page, hasMore:false", exact.data.chargebacks.length === total && exact.data.hasMore === false, { n: exact.data.chargebacks.length });
  const oneShort = await get(`?limit=${total - 1}`);
  check("limit == total-1: hasMore:true, and page 2 holds the single remaining row", oneShort.data.hasMore === true && (await get(`?limit=${total - 1}&page=2`)).data.chargebacks.length === 1);

  const big = await get("?limit=1000");
  check("limit above the maximum is clamped to 100", big.data.limit === 100, big.data.limit);
  const zero = await get("?limit=0&page=0");
  check("limit=0 / page=0 fall back to defaults (50 / 1)", zero.data.limit === 50 && zero.data.page === 1, { limit: zero.data.limit, page: zero.data.page });
  const neg = await get("?limit=-5&page=-2");
  check("negative limit/page are clamped (limit 1, page 1)", neg.data.limit === 1 && neg.data.page === 1 && neg.data.chargebacks.length === 1, { limit: neg.data.limit, page: neg.data.page });
  const junk = await get("?limit=abc&page=xyz");
  check("non-numeric limit/page fall back to defaults", junk.status === 200 && junk.data.limit === 50 && junk.data.page === 1);

  for (const status of [...new Set((all ?? []).map(r => r.status))]) {
    const expected = (all ?? []).filter(r => r.status === status).length;
    const r = await get(`?status=${status}&limit=2`);
    check(`status=${status}: total reflects the filter (${expected}) and rows are bounded`, r.data.total === expected && r.data.chargebacks.length <= 2 && r.data.chargebacks.every((c: { status: string }) => c.status === status), { total: r.data.total, expected });
  }
  const none = await get("?status=does_not_exist");
  check("a filter matching nothing returns an empty first page, total 0", none.data.total === 0 && none.data.chargebacks.length === 0 && none.data.hasMore === false, none.data);

  // Same boundary handling on the two already-paginated ticket lists.
  const adminTotal = (await supabase.from("support_tickets").select("id", { count: "exact", head: true }).eq("org_id", ORG_ID)).count ?? 0;
  const adminBeyond = await fetch(`${API}/support/admin/tickets?limit=20&page=${Math.ceil(adminTotal / 20) + 3}`, { headers: { Authorization: `Bearer ${token}` } });
  const adminBeyondJson = await adminBeyond.json() as any;
  check("admin tickets: a page past the last returns 200, empty list, correct total", adminBeyond.status === 200 && adminBeyondJson.tickets.length === 0 && adminBeyondJson.total === adminTotal, { status: adminBeyond.status, total: adminBeyondJson.total, adminTotal });
  const adminLast = await fetch(`${API}/support/admin/tickets?limit=20&page=${Math.ceil(adminTotal / 20)}`, { headers: { Authorization: `Bearer ${token}` } });
  const adminLastJson = await adminLast.json() as any;
  check("admin tickets: the real last page holds the remainder", adminLastJson.tickets.length === adminTotal - (Math.ceil(adminTotal / 20) - 1) * 20, adminLastJson.tickets.length);
  const adminFiltered = await fetch(`${API}/support/admin/tickets?status=Closed&page=99`, { headers: { Authorization: `Bearer ${token}` } });
  check("admin tickets: past-the-end with a filter also returns 200", adminFiltered.status === 200 && (await adminFiltered.json() as any).tickets.length === 0);

  const custEmail = `p2-cust-${Date.now()}@chiuba-supportp2-verify.test`;
  const { data: cu } = await supabase.auth.admin.createUser({ email: custEmail, password, email_confirm: true });
  const { data: cs } = await createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!).auth.signInWithPassword({ email: custEmail, password });
  const custToken = cs.session!.access_token;
  for (let i = 0; i < 3; i++) {
    await fetch(`${API}/support/tickets`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${custToken}` }, body: JSON.stringify({ topic: "Other", issue: "General feedback", description: `ZZ_TEST_P2 ticket ${i} ${Date.now()}`, clientRequestId: `zz-p2-${Date.now()}-${i}` }) });
  }
  void cu;
  const cget = async (qs: string) => (await (await fetch(`${API}/support/tickets${qs}`, { headers: { Authorization: `Bearer ${custToken}` } })).json()) as any;
  const c1 = await cget("?limit=2&page=1"), c2 = await cget("?limit=2&page=2"), c3 = await cget("?limit=2&page=3");
  check("my tickets: 3 tickets over limit 2 → pages of 2, 1, then empty (no error) with total 3", c1.tickets.length === 2 && c2.tickets.length === 1 && c3.success === true && c3.tickets.length === 0 && c3.total === 3 && c1.total === 3, { c1: c1.tickets?.length, c2: c2.tickets?.length, c3: c3 });
  check("my tickets: pages don't overlap", new Set([...c1.tickets, ...c2.tickets].map((t: { id: string }) => t.id)).size === 3);

  const noAuth = await fetch(`${API}/support/admin/chargebacks`);
  check("unauthenticated request still rejected (401)", noAuth.status === 401);

  console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch(e => { console.error("SCRIPT ERROR:", e); process.exit(2); });
