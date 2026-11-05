import { db, rpcHandlers } from "./fakeMoney";

// A CONTRACT MIRROR of the SQL function admit_member_atomic
// (supabase/migrations/20261028120000_admit_member_atomic.sql, count updated by 20261030140000_membership_limit_guard.sql), for tests that run
// without a database. It encodes the same decisions in the same order and, like
// the real function, has no await inside its body, so it runs as one indivisible
// step. What it proves: the application calls the function correctly, passes the
// configured limit, and handles every status it can return. What it does NOT
// prove: that the SQL itself is correct or that Postgres' locks serialise real
// concurrent requests. That needs the migration applied to a test database.

type Row = Record<string, any>;
const table = (n: string): Row[] => ((db as any)[n] ??= []);

export function installAdmitMemberAtomic() {
  rpcHandlers.admit_member_atomic = (a: { p_member_id: string; p_user_id: string; p_max_active_groups: number; p_increment_count?: boolean }) => {
    const member = table("group_members").find(m => m.id === a.p_member_id);
    if (!member || member.user_id !== a.p_user_id) return { data: "not_found", error: null };
    const group = table("groups").find(g => g.id === member.group_id);
    if (!group) return { data: "not_found", error: null };
    if (member.status !== "invited" && member.status !== "requested") return { data: "not_pending", error: null };
    if (group.status !== "forming") return { data: "not_accepting", error: null };
    const increment = a.p_increment_count ?? true;
    if (increment && (group.current_member_count ?? 0) >= group.max_members) return { data: "full", error: null };
    // Dissolved and completed groups do not count (20261030150000_live_group_membership_and_rejoin.sql).
    const active = table("group_members").filter(m => m.user_id === a.p_user_id && m.status === "active" && !["dissolved", "completed"].includes(table("groups").find(g => g.id === m.group_id)?.status)).length;
    if (active >= a.p_max_active_groups) return { data: "group_limit", error: null };
    member.status = "active"; member.joined_at = new Date().toISOString();
    if (increment) group.current_member_count = (group.current_member_count ?? 0) + 1;
    return { data: "ok", error: null };
  };
}

export function removeAdmitMemberAtomic() { delete rpcHandlers.admit_member_atomic; }
