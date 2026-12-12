// FG-30 (founder-authorised 11 December 2026): the DATABASE reservation trigger (proposed, unapplied: supabase/proposed/20261210110000_daily_outflow_reservation.sql) refuses an insert that would pass the customer's daily limit with the
// message DAILY_LIMIT_EXCEEDED. lib/idempotency.ts turns that refusal into this typed error and the outward-payment routes answer it as a 403, exactly as they already do for NEW_DEVICE_CAP_EXCEEDED. The wording follows the rule engine's own
// daily-limit answer ("Daily limit reached. ... You have N remaining today."); no new promise is made. The trigger's DETAIL carries used, requested and limit; nothing else reaches the customer.
export const DAILY_LIMIT_DB_MESSAGE = "DAILY_LIMIT_EXCEEDED";

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;

/** The customer-facing sentence for a refusal, built only from the trigger's DETAIL ("used=A requested=B limit=C"). */
export function dailyLimitMessage(detail?: string | null): string {
  const m = /used=([\d.]+)\s+requested=([\d.]+)\s+limit=([\d.]+)/.exec(detail ?? "");
  if (!m) return "Daily limit reached. This payment would take you over your daily limit for today.";
  const used = Number(m[1]), limit = Number(m[3]);
  return `Daily limit reached. Your account allows ${naira(limit)} per day. You have ${naira(Math.max(0, limit - used))} remaining today.`;
}

export class DailyLimitExceededError extends Error {
  constructor(detail?: string | null) {
    super(dailyLimitMessage(detail));
    this.name = "DailyLimitExceededError";
  }
}

export function isDailyLimitExceeded(err: unknown): err is DailyLimitExceededError {
  return err instanceof DailyLimitExceededError;
}
