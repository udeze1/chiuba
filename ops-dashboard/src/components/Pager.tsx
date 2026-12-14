// Minimal Prev/Next control for the paginated admin list routes
// (page/limit/total — same shape support.ts's tickets and chargebacks return).
export function Pager({
  page,
  limit,
  total,
  onChange,
}: {
  page: number;
  limit: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const pageCount = Math.max(1, Math.ceil(total / limit));
  if (total <= limit) return null; // everything fits on one page — nothing to page through

  const from = (page - 1) * limit + 1;
  const to = Math.min(page * limit, total);
  const btn = "rounded-lg border border-gray-200 text-sm font-semibold text-chiuba-text px-3 py-1.5 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div className="flex items-center justify-between mt-4 pt-4 border-t border-gray-100 text-sm text-chiuba-text-secondary">
      <span>
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <button className={btn} onClick={() => onChange(page - 1)} disabled={page <= 1}>
          ← Previous
        </button>
        <span className="px-1">
          Page {page} of {pageCount}
        </span>
        <button className={btn} onClick={() => onChange(page + 1)} disabled={page >= pageCount}>
          Next →
        </button>
      </div>
    </div>
  );
}
