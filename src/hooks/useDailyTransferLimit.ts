import { useEffect, useState } from "react";
import { apiRequest } from "../lib/apiClient";

type AccountLimitsResponse = {
  currentTier: number;
  tiers: { tier: number; dailyLimit: number; maxBalance: number | null }[];
};

// The real, per-tier CBN daily outflow cap (backend/src/lib/rules.ts's
// CBN_LIMITS) — reuses the existing GET /wallet/account-limits endpoint
// (already called elsewhere: AccountLimitsScreen, PersonalProfileScreen's
// tier badge). There is no separate "per-transaction maximum" anywhere in
// the real rule engine, only a cumulative daily limit — this is the honest
// equivalent of a "transaction limit" caption, not a fabricated figure.
export function useDailyTransferLimit() {
  const [dailyLimit, setDailyLimit] = useState<number | null>(null);

  useEffect(() => {
    apiRequest<AccountLimitsResponse>("/wallet/account-limits")
      .then((res) => {
        const tier = res.tiers.find((t) => t.tier === res.currentTier);
        setDailyLimit(tier?.dailyLimit ?? null);
      })
      .catch(() => setDailyLimit(null));
  }, []);

  return dailyLimit;
}
