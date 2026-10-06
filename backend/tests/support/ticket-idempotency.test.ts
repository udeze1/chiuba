import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";

// The multi-instance guarantee lives in the database, not in any server's
// memory: support_tickets has UNIQUE (user_id, idempotency_key). These tests
// hit that index directly — N simultaneous inserts stand in for N requests
// landing on N backend instances at once — so they prove the guarantee holds
// no matter which process does the insert.

const ORG_ID = process.env.CHIUBA_ORG_ID!;

function ticketRow(userId: string, key: string | null, tag: string) {
  return {
    org_id: ORG_ID, user_id: userId, ticket_type: "Other", subject: "ZZ_TEST_IDEMPOTENCY",
    description: `ZZ_TEST ${tag}`, status: "open", priority: "normal", idempotency_key: key,
  };
}

describe("support ticket idempotency — database level", () => {
  it("25 simultaneous inserts with the same (user, key) create exactly one ticket", async () => {
    const user = await createTestUser("ticket-idem-race", { withPhone: false });
    const key = `c:race-${Date.now()}`;

    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) => supabase.from("support_tickets").insert(ticketRow(user.userId, key, `race-${i}`)).select("id")),
    );

    const succeeded = results.filter(r => !r.error);
    const rejected = results.filter(r => r.error);
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(24);
    expect(rejected.every(r => r.error!.code === "23505")).toBe(true);

    const { count } = await supabase.from("support_tickets").select("id", { count: "exact", head: true })
      .eq("user_id", user.userId).eq("idempotency_key", key);
    expect(count).toBe(1);
  });

  it("the same key for two different users does not collide", async () => {
    const a = await createTestUser("ticket-idem-a", { withPhone: false });
    const b = await createTestUser("ticket-idem-b", { withPhone: false });
    const key = `c:shared-${Date.now()}`;
    const [ra, rb] = await Promise.all([
      supabase.from("support_tickets").insert(ticketRow(a.userId, key, "a")).select("id"),
      supabase.from("support_tickets").insert(ticketRow(b.userId, key, "b")).select("id"),
    ]);
    expect(ra.error).toBeNull();
    expect(rb.error).toBeNull();
  });

  it("different keys for one user all succeed (legitimate separate tickets are unaffected)", async () => {
    const user = await createTestUser("ticket-idem-distinct", { withPhone: false });
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => supabase.from("support_tickets").insert(ticketRow(user.userId, `c:distinct-${Date.now()}-${i}`, `d-${i}`)).select("id")),
    );
    expect(results.every(r => !r.error)).toBe(true);
  });

  it("tickets with no key (every pre-existing row) are never constrained", async () => {
    const user = await createTestUser("ticket-idem-null", { withPhone: false });
    const results = await Promise.all(
      Array.from({ length: 3 }, (_, i) => supabase.from("support_tickets").insert(ticketRow(user.userId, null, `n-${i}`)).select("id")),
    );
    expect(results.every(r => !r.error)).toBe(true);
  });
});
