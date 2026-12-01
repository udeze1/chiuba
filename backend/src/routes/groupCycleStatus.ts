import { Router } from "express";
import { supabase } from "../lib/supabase";
import { authMiddleware } from "../middleware/auth";
import { safeClientMessage } from "../lib/customerErrors";
import { computeMemberCycleStatus } from "../lib/memberCycleStatus";

// GET /groups/:groupId/my-cycle-status — "have I paid this cycle?", for the caller ONLY.
// Additive and read-only: it never writes, and it does not decide whether a payment is allowed (POST /groups/contribute does that).
// Returns exactly four fields: cycle, dueDate, graceEndsAt, status. No scores, no amounts, no other member's row.
//
// Mounted at "/groups" just before the main groups router (see index.ts). Auth is attached to THIS route only (not router.use), so
// requests for other /groups paths pass through untouched and are still authenticated once, by the groups router, exactly as before.
// It is the same authMiddleware the groups router uses (`router.use(authMiddleware)`).
const router = Router();

router.get("/:groupId/my-cycle-status", authMiddleware, async (req, res) => {
  const { groupId } = req.params;

  try {
    // Same membership test as /mine (active or defaulted); a member who left, or was never in the group, is refused.
    const { data: member, error: memberErr } = await supabase
      .from("group_members")
      .select("id, status")
      .eq("group_id", groupId)
      .eq("user_id", req.userId)
      .in("status", ["active", "defaulted"])
      .maybeSingle();
    if (memberErr) throw new Error(memberErr.message);
    if (!member) {
      res.status(403).json({ error: "You are not a member of this group" });
      return;
    }

    const { data: group, error: groupErr } = await supabase
      .from("groups")
      .select("status, current_cycle")
      .eq("id", groupId)
      .maybeSingle();
    if (groupErr) throw new Error(groupErr.message);

    // The same "current cycle" rule /contribute uses.
    const currentCycle: number | null = group && group.status === "active" ? (group.current_cycle ?? 1) : null;

    if (!group || currentCycle === null) {
      res.json({ cycle: null, dueDate: null, graceEndsAt: null, status: "not_started" });
      return;
    }

    const { data: cycleRow, error: cycleErr } = await supabase
      .from("group_cycles")
      .select("due_date, grace_ends_at")
      .eq("group_id", groupId)
      .eq("cycle_number", currentCycle)
      .maybeSingle();
    if (cycleErr) throw new Error(cycleErr.message);

    if (!cycleRow) {
      res.json({ cycle: currentCycle, dueDate: null, graceEndsAt: null, status: "not_started" });
      return;
    }

    // The caller's OWN row only (member_id is the caller's membership row).
    const { data: row, error: rowErr } = await supabase
      .from("group_cycle_contributions")
      .select("status, transaction_id")
      .eq("group_id", groupId)
      .eq("cycle_number", currentCycle)
      .eq("member_id", member.id)
      .maybeSingle();
    if (rowErr) throw new Error(rowErr.message);

    // A claim whose transaction has already FAILED is a dead attempt, not a payment in flight.
    let claimTransactionFailed = false;
    if (row && row.transaction_id && !["paid_early", "paid_on_time", "paid_late", "recovered"].includes(row.status)) {
      const { data: claimTx, error: txErr } = await supabase
        .from("transactions")
        .select("status")
        .eq("id", row.transaction_id)
        .maybeSingle();
      if (txErr) throw new Error(txErr.message);
      claimTransactionFailed = claimTx?.status === "failed";
    }

    const status = computeMemberCycleStatus({
      groupActive: true,
      dueDate: cycleRow.due_date,
      graceEndsAt: cycleRow.grace_ends_at,
      row: row ? { status: row.status, transaction_id: row.transaction_id } : null,
      claimTransactionFailed,
    });

    res.json({ cycle: currentCycle, dueDate: cycleRow.due_date, graceEndsAt: cycleRow.grace_ends_at, status });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to load your cycle status") });
  }
});

export default router;
