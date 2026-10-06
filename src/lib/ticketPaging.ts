// Pure helper for the customer's My Tickets list, which pages through
// GET /support/tickets (page/limit/total). Kept free of React Native imports so
// it is unit-testable.
//
// `append` = this page is a continuation of what's already on screen. Pages are
// de-duplicated by id: a ticket created or updated between two page requests
// can shift the ordering, and the same ticket must never appear twice.
// `hasMore` is false when the server returned nothing (past the last page) or
// we already hold `total` tickets — so the list can never request pages forever.
export function mergeTicketPage<T extends { id: string }>(
  existing: T[],
  incoming: T[],
  total: number,
  append: boolean,
): { items: T[]; hasMore: boolean } {
  if (!append) return { items: incoming, hasMore: incoming.length > 0 && incoming.length < total };
  const seen = new Set(existing.map((t) => t.id));
  const items = [...existing, ...incoming.filter((t) => !seen.has(t.id))];
  return { items, hasMore: incoming.length > 0 && items.length < total };
}
