import { useEffect, useState } from "react";
import { apiRequest } from "./apiClient";

// Tickets waiting on staff (brand-new, or the customer replied last). Polled so
// the nav badge and the ticket list stay current without a manual refresh.
// A failed poll keeps the last known value — a flaky network must not make the
// badge flicker to zero and hide real work.
export type SupportAttention = {
  awaitingStaff: number;
  unassigned: number;
  oldestWaitingMinutes: number | null;
  tickets: { ticketId: string; reason: "new_ticket" | "customer_replied"; waitingSince: string }[];
};

export function useSupportAttention(intervalMs = 60_000): SupportAttention | null {
  const [attention, setAttention] = useState<SupportAttention | null>(null);

  useEffect(() => {
    let cancelled = false;
    const poll = () =>
      apiRequest<SupportAttention>("/support/admin/attention")
        .then((res) => { if (!cancelled) setAttention(res); })
        .catch(() => undefined);
    poll();
    const timer = setInterval(poll, intervalMs);
    return () => { cancelled = true; clearInterval(timer); };
  }, [intervalMs]);

  return attention;
}
