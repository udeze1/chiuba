import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Support gap fixes (attachment-later, My Tickets paging), technical
 * verification against a running backend on :3000. NOT physical-device verification.
 * Run: npx ts-node --transpile-only scripts/verify_support_gaps.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/lib/supabase";
import { mergeTicketPage } from "../../src/lib/ticketPaging";

const API = "http://localhost:3000";
const ORG_ID = process.env.CHIUBA_ORG_ID!;
let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) console.log(`  PASS  ${label}`);
  else { failures++; console.log(`  FAIL  ${label}`); if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`); }
}
async function user(prefix: string) {
  const email = `${prefix}-${Date.now()}@chiuba-supportgaps-verify.test`, password = `Verify!${Date.now()}`;
  const { data: c, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const { data: s } = await createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!).auth.signInWithPassword({ email, password });
  return { userId: c.user!.id, token: s.session!.access_token };
}
async function api(token: string | null, method: string, p: string, body?: unknown) {
  const res = await fetch(`${API}${p}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

// The same three calls src/lib/ticketAttachment.ts uploadTicketAttachment() makes.
async function appUpload(token: string, ticketId: string, bytes: Buffer, mimeType: string) {
  const u = await api(token, "GET", `/support/upload-url?contentType=${encodeURIComponent(mimeType)}`);
  if (u.status !== 200) return { stage: "upload-url", status: u.status, data: u.data, path: "" };
  const put = await fetch(u.data.uploadUrl, { method: "PUT", headers: { "Content-Type": mimeType }, body: new Uint8Array(bytes) });
  if (!put.ok) return { stage: "put", status: put.status, data: null, path: "" };
  const rec = await api(token, "POST", `/support/tickets/${ticketId}/attachments`, { fileUrl: u.data.path, fileType: mimeType });
  return { stage: "record", status: rec.status, data: rec.data, path: u.data.path as string };
}

async function main() {
  console.log("CHiUBA — Support gap fixes, technical verification\n====================================================");
  const owner = await user("gap-owner");
  const other = await user("gap-other");

  // 1. Attachment added later, from an existing ticket
  console.log("\n[1] Attachment-later (the customer upload path used by TicketDetailScreen)");
  const created = await api(owner.token, "POST", "/support/tickets", { topic: "Transactions & Payments", issue: "Failed transaction", description: `ZZ_TEST_GAPS attach-later ${Date.now()}`, clientRequestId: `zz-gap-${Date.now()}` });
  const ticketId: string = created.data.ticketId;
  check("ticket created without any attachment", created.status === 201 && !!ticketId, created.data);

  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const r1 = await appUpload(owner.token, ticketId, png, "image/png");
  check("owner uploads a PNG to the existing ticket (upload-url, PUT, record: 201)", r1.stage === "record" && r1.status === 201, r1);
  const pdf = Buffer.from("%PDF-1.4\n%ZZ_TEST\n");
  const r2 = await appUpload(owner.token, ticketId, pdf, "application/pdf");
  check("owner adds a second attachment (PDF) later too", r2.stage === "record" && r2.status === 201, r2);

  const detail = await api(owner.token, "GET", `/support/tickets/${ticketId}`);
  check("ticket detail lists both attachments with signed URLs (existing viewing behaviour)", detail.data.attachments?.length === 2 && detail.data.attachments.every((a: any) => typeof a.signedUrl === "string"), detail.data.attachments);
  const pngLink = await fetch(detail.data.attachments.find((a: any) => a.file_type === "image/png").signedUrl);
  const got = Buffer.from(await pngLink.arrayBuffer());
  check("the signed URL returns exactly the uploaded bytes", pngLink.ok && got.equals(png), { ok: pngLink.ok, len: got.length });
  const stored = (await supabase.from("ticket_attachments").select("file_url, uploaded_by").eq("ticket_id", ticketId)).data ?? [];
  check("stored as a private path under the owner's id, uploaded_by = owner", stored.length === 2 && stored.every(a => a.file_url.startsWith(`tickets/${owner.userId}/`) && a.uploaded_by === owner.userId), stored);

  const stranger = await appUpload(other.token, ticketId, png, "image/png");
  check("another customer cannot attach to this ticket (404, even with their own valid upload)", stranger.stage === "record" && stranger.status === 404, stranger);
  const spoof = await api(other.token, "POST", `/support/tickets/${ticketId}/attachments`, { fileUrl: r1.path, fileType: "image/png" });
  check("another customer cannot re-use the owner's storage path (403)", spoof.status === 403, spoof);
  const spoof2 = await api(owner.token, "POST", `/support/tickets/${ticketId}/attachments`, { fileUrl: `tickets/${other.userId}/x.jpg`, fileType: "image/jpeg" });
  check("owner cannot attach someone else's storage path (403)", spoof2.status === 403, spoof2);
  const otherView = await api(other.token, "GET", `/support/tickets/${ticketId}`);
  check("another customer cannot read the ticket or its attachments (404)", otherView.status === 404, otherView.status);
  const noAuth1 = await api(null, "GET", "/support/upload-url?contentType=image/png");
  const noAuth2 = await api(null, "POST", `/support/tickets/${ticketId}/attachments`, { fileUrl: r1.path });
  check("unauthenticated upload-url / attach rejected (401)", noAuth1.status === 401 && noAuth2.status === 401, [noAuth1.status, noAuth2.status]);

  const badType = await api(owner.token, "GET", "/support/upload-url?contentType=text/html");
  check("unsupported type refused by upload-url (400)", badType.status === 400, badType);
  const badRecord = await api(owner.token, "POST", `/support/tickets/${ticketId}/attachments`, { fileUrl: r1.path, fileType: "text/html" });
  check("unsupported type refused when recording (400)", badRecord.status === 400, badRecord);
  const u = await api(owner.token, "GET", "/support/upload-url?contentType=image/png");
  const tooBig = await fetch(u.data.uploadUrl, { method: "PUT", headers: { "Content-Type": "image/png" }, body: new Uint8Array(5_000_001) });
  check("storage rejects a file over 5,000,000 bytes (the limit the app now enforces)", !tooBig.ok, tooBig.status);
  const u2 = await api(owner.token, "GET", "/support/upload-url?contentType=image/png");
  const atLimit = await fetch(u2.data.uploadUrl, { method: "PUT", headers: { "Content-Type": "image/png" }, body: new Uint8Array(5_000_000) });
  check("storage accepts a file of exactly 5,000,000 bytes", atLimit.ok, atLimit.status);

  // 2. My Tickets pagination
  console.log("\n[2] My Tickets paging (the exact requests MyTicketsScreen makes)");
  const pager = await user("gap-pager");
  const now = Date.now();
  const rows = Array.from({ length: 45 }, (_, i) => ({
    org_id: ORG_ID, user_id: pager.userId, ticket_type: "Other", subject: `ZZ_TEST_GAPS ticket ${i + 1}`,
    description: "ZZ_TEST paging", status: i < 30 ? "open" : "resolved", priority: "normal",
    created_at: new Date(now - (45 - i) * 60_000).toISOString(),   // ticket 45 is the newest
  }));
  const ins = await supabase.from("support_tickets").insert(rows);
  check("45 tickets inserted for one customer (30 open, 15 resolved)", !ins.error, ins.error);

  const get = (qs: string) => api(pager.token, "GET", `/support/tickets?${qs}`);
  const p1 = await get("page=1&limit=20"), p2 = await get("page=2&limit=20"), p3 = await get("page=3&limit=20"), p4 = await get("page=4&limit=20");
  check("pages of 20 / 20 / 5 / then an empty page, all HTTP 200, total 45", [p1, p2, p3, p4].every(r => r.status === 200) && p1.data.tickets.length === 20 && p2.data.tickets.length === 20 && p3.data.tickets.length === 5 && p4.data.tickets.length === 0 && p4.data.total === 45, [p1, p2, p3, p4].map(r => [r.status, r.data.tickets?.length]));
  const all = [...p1.data.tickets, ...p2.data.tickets, ...p3.data.tickets];
  check("no ticket repeated and none missing across pages", new Set(all.map((t: any) => t.id)).size === 45);
  check("newest first across pages (ticket 45 down to ticket 1) - ordering preserved", all.every((t: any, i: number) => t.title === `ZZ_TEST_GAPS ticket ${45 - i}`), all.slice(0, 3).map((t: any) => t.title));

  // simulate the screen's own load-more loop with the real mergeTicketPage helper
  let requests = 0, page = 1;
  const first = await get("page=1&limit=20"); requests++;
  let m = mergeTicketPage<any>([], first.data.tickets, first.data.total, false);
  while (m.hasMore && requests < 10) {
    page++; const r = await get(`page=${page}&limit=20`); requests++;
    m = mergeTicketPage<any>(m.items, r.data.tickets, r.data.total, true);
  }
  check("the screen's load-more loop ends with all 45 tickets, in order, after exactly 3 requests", m.items.length === 45 && requests === 3 && m.hasMore === false && m.items.every((t: any, i: number) => t.title === `ZZ_TEST_GAPS ticket ${45 - i}`), { n: m.items.length, requests });

  const open1 = await get("page=1&limit=20&status=Open"), open2 = await get("page=2&limit=20&status=Open"), open3 = await get("page=3&limit=20&status=Open");
  check("filtered paging (Open = 30): 20, 10, then empty, total 30", open1.data.tickets.length === 20 && open2.data.tickets.length === 10 && open3.status === 200 && open3.data.tickets.length === 0 && open1.data.total === 30, [open1.data.tickets.length, open2.data.tickets.length, open3.data.tickets.length, open1.data.total]);
  const res = await get("page=1&limit=20&status=Resolved");
  check("Resolved filter: 15 tickets on one page, total 15, nothing more to load", res.data.tickets.length === 15 && res.data.total === 15 && mergeTicketPage<any>([], res.data.tickets, res.data.total, false).hasMore === false);
  const inprog = await get("page=1&limit=20&status=In%20Progress");
  check("a filter with no tickets: empty list, total 0", inprog.status === 200 && inprog.data.tickets.length === 0 && inprog.data.total === 0);
  const noParams = await api(pager.token, "GET", "/support/tickets");
  check("the old no-parameter call still returns the first 20 (unchanged behaviour)", noParams.data.tickets.length === 20 && noParams.data.total === 45);

  const otherList = await api(other.token, "GET", "/support/tickets?page=1&limit=20");
  check("ownership: another customer sees none of these 45 tickets", otherList.data.tickets.every((t: any) => !String(t.title).startsWith("ZZ_TEST_GAPS ticket")), otherList.data.total);
  const fresh = await user("gap-empty");
  const emptyList = await api(fresh.token, "GET", "/support/tickets?page=1&limit=20");
  check("a customer with no tickets gets an empty first page", emptyList.status === 200 && emptyList.data.tickets.length === 0 && emptyList.data.total === 0);

  console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch(e => { console.error("SCRIPT ERROR:", e); process.exit(2); });
