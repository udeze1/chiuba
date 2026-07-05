import type { Request, Response, NextFunction, RequestHandler } from "express";
import { supabase } from "../lib/supabase";

// ── Layer 18 — Trust Score Gating (Spec: "Trust is Computed, Not Assumed") ────
//
// From the CHiUBA security spec:
//   low trust  (< 0.3) → restricted transactions
//   medium trust (0.3–0.7) → limited flow
//   high trust  (≥ 0.7) → full access
//
// Trust scores are written by Layer 13 (Credit & Trust Scoring Engine)
// into financial_identity_snapshots.trust_score.
//
// Usage:
//   router.post("/large-transfer", requireMinTrust(TRUST.HIGH), handler)
//   router.post("/transfer",       requireMinTrust(TRUST.MEDIUM), handler)

export const TRUST = {
  LOW:    0.0,
  MEDIUM: 0.3,
  HIGH:   0.7,
} as const;

export function requireMinTrust(minScore: number): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.userId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    const { data: snapshot } = await supabase
      .from("financial_identity_snapshots")
      .select("trust_score")
      .eq("user_id", req.userId)
      .order("snapshot_date", { ascending: false })
      .limit(1)
      .maybeSingle();

    const trustScore = (snapshot?.trust_score as number | null) ?? 0;

    if (trustScore < minScore) {
      res.status(403).json({
        error:      "Your trust score is too low for this operation.",
        trustScore,
        required:   minScore,
        code:       "TRUST_GATE_BLOCKED",
      });
      return;
    }

    next();
  };
}
