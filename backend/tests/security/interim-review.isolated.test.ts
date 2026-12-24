import { describe, it, expect } from "vitest";
import { buildInterimReview, type Tx } from "../../src/lib/interimReview";
import fs from "node:fs";
import path from "node:path";
import { REVIEW_SQL, rowsFromResponse } from "../../src/lib/dailyReviewReadOnly";

// SYNTHETIC records only: this rehearses the review. It is not evidence that any review has been performed.
const now = new Date("2026-12-08T08:00:00Z");
const at = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const tx = (id: string, type: string, user: string | null, hours: number, over: Partial<Tx> = {}): Tx => ({ id, transaction_type: type, status: "success", total_amount: 5000, initiated_by: user, created_at: at(hours), metadata: type === "withdrawal" ? { bank_code: "058", bank_account_number: "0123456789" } : {}, ...over });
const run = (transactions: Tx[], amlCases: any[] = [], admins = [{ user_id: "founder", role: "super_admin" }]) => buildInterimReview({ transactions, amlCases, admins }, now);

describe("interim daily review", () => {
  it("nothing to investigate on an ordinary day", () => { expect(run([tx("d", "deposit", "ada", 2), tx("w", "withdrawal", "bola", 1)]).exceptions).toBe(0); });
  it("money in then straight out, a shared destination, a missing destination, a stuck item, duplicate cases and an extra staff account are exceptions", () => {
    const r = run([tx("d1", "deposit", "ada", 3), tx("w1", "withdrawal", "ada", 1), tx("w2", "withdrawal", "chi", 30), tx("w3", "withdrawal", "obi", 5, { metadata: {} }), tx("p", "bill", "obi", 48, { status: "pending" })],
      [{ id: "c1", user_id: "ada", case_status: "open" }, { id: "c2", user_id: "ada", case_status: "reviewing" }], [{ user_id: "founder", role: "super_admin" }, { user_id: "other", role: "support" }]);
    expect(r.exceptions).toBe(6); expect(r.text).toContain("****6789"); expect(r.text).not.toContain("0123456789");
  });
});

describe("daily review runs only read-only", () => {
  const ok = { ran_as: "supabase_read_only_user", read_only: "on", transactions: [], amlCases: [], admins: [] };
  it("accepts only an answer the database confirms was read-only", () => {
    expect(rowsFromResponse([{ review: ok }]).transactions).toEqual([]);
    for (const bad of [{ ...ok, ran_as: "postgres" }, { ...ok, read_only: "off" }, { ...ok, admins: undefined }]) expect(() => rowsFromResponse([{ review: bad }])).toThrow();
    expect(() => rowsFromResponse({ message: "error" })).toThrow();
  });
  it("is one SELECT, never returns a full bank account number, and the script holds no write-capable credential", () => {
    expect(REVIEW_SQL.trim().startsWith("SELECT")).toBe(true); expect(REVIEW_SQL).not.toContain(";");
    expect(REVIEW_SQL).not.toMatch(/\b(insert|update|delete|truncate|alter|drop|create|grant)\b/i);
    expect(REVIEW_SQL).toContain("md5(metadata->>'bank_account_number')");
    const script = fs.readFileSync(path.join(__dirname, "../../scripts/daily_review.ts"), "utf8");
    expect(script).not.toMatch(/from "dotenv|lib\/supabase|SERVICE_ROLE|access-token/);
    expect(script.match(/fetch\(/g)).toHaveLength(1);
    expect(script.indexOf('startsWith("sbp_fc")')).toBeGreaterThan(-1); expect(script.indexOf('startsWith("sbp_fc")')).toBeLessThan(script.indexOf("fetch("));
  });
});
