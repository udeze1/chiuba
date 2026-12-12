import type { Request, Response, NextFunction } from "express";

// OW-80 (approved Day 14): POST /wallet/deposit credits a wallet after asking the PAYMENT PROVIDER to confirm. With the mock provider that always succeeds, so in any environment where mock mode is on the route
// creates wallet money without a real funding event. The mobile app does not call it (its Add Money flow is the bank-transfer path); only verification scripts and one signing test do.
//
// POLICY (fail-closed): the route exists ONLY when ALL of these hold, otherwise it answers 404 (as if it did not exist) before any other work:
//   APP_ENV === "development"  AND  VFD_MOCK_MODE === "true"  AND  NODE_ENV is "development" or "test".
// The founder's wording is "NODE_ENV is not production". This is deliberately STRICTER in one way: an unset or unrecognised NODE_ENV (for example "prod", "staging", "Production ") also keeps the route closed, because a missing or
// misspelled value must never open a money-creating route. Values are compared exactly (no trimming or case folding): anything unexpected is closed.
export function isMockFundingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.APP_ENV === "development" && env.VFD_MOCK_MODE === "true" && (env.NODE_ENV === "development" || env.NODE_ENV === "test");
}

/** First middleware on POST /wallet/deposit: a 404 unless mock funding is explicitly enabled. Nothing is created, credited or audited when it refuses. */
export function mockFundingOnly(req: Request, res: Response, next: NextFunction): void {
  if (isMockFundingEnabled()) { next(); return; }
  console.warn("[mock-funding] POST /wallet/deposit refused: mock funding is not enabled in this environment");
  res.status(404).json({ error: "Not found" });
}
