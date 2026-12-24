import { describe, it, expect } from "vitest";
// The customer app's pure logic, imported straight from the app source.
import { mergeTicketPage } from "../../../src/lib/ticketPaging";
import { checkTicketAttachment, MAX_ATTACHMENT_BYTES, ALLOWED_ATTACHMENT_MIME_TYPES } from "../../../src/lib/ticketAttachmentRules";

const t = (n: number) => ({ id: `t${n}` });
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => t(from + i));

describe("My Tickets paging (mergeTicketPage)", () => {
  it("first page replaces the list; hasMore only while total exceeds what we hold", () => {
    expect(mergeTicketPage([], range(1, 20), 45, false)).toEqual({ items: range(1, 20), hasMore: true });
    expect(mergeTicketPage([], range(1, 3), 3, false)).toEqual({ items: range(1, 3), hasMore: false });
  });

  it("an empty first page (no tickets) has nothing more to load", () => {
    expect(mergeTicketPage([], [], 0, false)).toEqual({ items: [], hasMore: false });
  });

  it("walks 45 tickets in pages of 20/20/5, in order, ending with hasMore=false", () => {
    let state = mergeTicketPage([], range(1, 20), 45, false);
    expect(state.hasMore).toBe(true);
    state = mergeTicketPage(state.items, range(21, 40), 45, true);
    expect(state.items).toHaveLength(40);
    expect(state.hasMore).toBe(true);
    state = mergeTicketPage(state.items, range(41, 45), 45, true);
    expect(state.items.map((x) => x.id)).toEqual(range(1, 45).map((x) => x.id));
    expect(state.hasMore).toBe(false);
  });

  it("exactly one full page: no phantom second page", () => {
    expect(mergeTicketPage([], range(1, 20), 20, false).hasMore).toBe(false);
  });

  it("a page past the end (empty) stops the loop even if total is stale/higher", () => {
    const held = range(1, 40);
    expect(mergeTicketPage(held, [], 45, true)).toEqual({ items: held, hasMore: false });
  });

  it("never shows a ticket twice when the ordering shifts between requests", () => {
    const held = range(1, 20);
    // a new ticket was created, so page 2 starts with a ticket already shown on page 1
    const page2 = [t(20), ...range(21, 39)];
    const merged = mergeTicketPage(held, page2, 41, true);
    expect(new Set(merged.items.map((x) => x.id)).size).toBe(merged.items.length);
    expect(merged.items).toHaveLength(39);
    expect(merged.hasMore).toBe(true);
  });

  it("a page made only of duplicates doesn't end paging early while tickets remain", () => {
    const held = range(1, 20);
    const merged = mergeTicketPage(held, range(1, 5), 30, true);
    expect(merged.items).toHaveLength(20);
    expect(merged.hasMore).toBe(true); // next request will move forward; empty page ends it
  });
});

describe("ticket attachment rules (checkTicketAttachment)", () => {
  it("uses the storage bucket's real limit (5,000,000 bytes) and the three allowed types", () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(5_000_000);
    expect(ALLOWED_ATTACHMENT_MIME_TYPES.sort()).toEqual(["application/pdf", "image/jpeg", "image/jpg", "image/png"]);
  });
  it("accepts PNG / JPG / PDF up to the limit", () => {
    expect(checkTicketAttachment({ mimeType: "image/png", size: 1000 })).toBeNull();
    expect(checkTicketAttachment({ mimeType: "image/jpeg", size: 1000 })).toBeNull();
    expect(checkTicketAttachment({ mimeType: "application/pdf", size: MAX_ATTACHMENT_BYTES })).toBeNull();
  });
  it("rejects one byte over the limit", () => {
    expect(checkTicketAttachment({ mimeType: "image/png", size: MAX_ATTACHMENT_BYTES + 1 })).toMatch(/5MB/);
  });
  it("rejects other types, missing type, and executables/html", () => {
    for (const mimeType of ["text/html", "application/zip", "application/x-msdownload", "image/gif", "", null, undefined]) {
      expect(checkTicketAttachment({ mimeType, size: 10 })).toMatch(/PNG, JPG, or PDF/);
    }
  });
});
