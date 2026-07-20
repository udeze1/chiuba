import { Router } from "express";
import { authMiddleware } from "../middleware/auth";
import { trackProductEvent } from "../lib/productAnalytics";

const router = Router();
router.use(authMiddleware);

// ─── POST /product-analytics/track ─────────────────────────────────────────
// Body: { eventType, screenName?, featureName?, metadata? }
// The Expo app's own tracking calls land here. No screens call this yet —
// see RECOMMENDATIONS.md for the frontend-instrumentation follow-up, which
// needs a product decision on which screens/funnels matter, not just
// engineering. The endpoint and pipeline are real and ready.
router.post("/track", async (req, res) => {
  const { eventType, screenName, featureName, metadata } = req.body;

  if (!eventType || typeof eventType !== "string") {
    res.status(400).json({ error: "eventType is required" });
    return;
  }

  try {
    await trackProductEvent({ userId: req.userId, eventType, screenName, featureName, metadata });
    res.status(200).json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to record event" });
  }
});

export default router;
