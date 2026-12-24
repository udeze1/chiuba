import { useCallback, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { apiRequest, ApiError } from "../lib/apiClient";

type BalanceResponse = {
  success: boolean;
  balance: number;
  spendableBalance?: number;
  restricted?: boolean;
  accountNumber: string;
  accountId: string;
  status: string;
};

// Real, live balance for payment screens — replaces the hardcoded
// WALLET_BALANCE_BILLS mock that every Bills & Utilities screen previously
// displayed regardless of the user's actual wallet state. GET /wallet/balance
// already existed and was already used elsewhere in the app; this hook is
// the first thing in the Bills module to actually call it.
export function useWalletBalance() {
  const [balance, setBalance] = useState<number | null>(null);
  // KYC D-K5: money received before verification is kept and shown, but cannot be spent until verification is complete. `restricted` says so; `balance` is always the full recorded balance.
  const [restricted, setRestricted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Returns the fetched value directly (not just via state) so callers that
  // need the freshest number immediately — e.g. an idempotent-replay payment
  // response that omits newBalance — can await it instead of reading stale
  // state from before this render.
  const refetch = useCallback(async (): Promise<number | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<BalanceResponse>("/wallet/balance");
      setBalance(res.balance);
      setRestricted(res.restricted === true);
      return res.balance;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your balance.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // Refetch every time the screen regains focus (e.g. returning here after
  // topping up elsewhere) — same convention as HomeScreen/ProfileScreen.
  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );

  return { balance, restricted, loading, error, refetch };
}
