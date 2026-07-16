// One key generated per user action (tap "Send", tap "Confirm"), never
// regenerated on retry — the whole point is that a retried/duplicated
// request carries the SAME key so the backend's findIdempotentReplay()
// recognizes it as the same attempt instead of a new transaction.
export function generateIdempotencyKey(): string {
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
}
