// Reads every row of a query, a page at a time.
//
// A bare PostgREST select returns at most 1,000 rows (the project default). A
// scheduled job that scans "all users" with a bare select therefore silently
// handles only the first 1,000 and ignores everyone else, with no error. That
// was found in the anniversary, dormant-account, security-setup, money-summary
// and SLA jobs: once the user base passed 1,000 they stopped reaching most users.
//
// The query builder is called once per page and MUST have a stable order (for
// example `.order("id")`), otherwise rows can repeat or be skipped between pages.
// A failed page throws: a job must fail visibly, not quietly process a partial
// list.

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

export const PAGE_SIZE = 1000;

export async function eachPage<T>(
  page: (from: number, to: number) => PageResult<T>,
  onPage: (rows: T[]) => Promise<void>,
  pageSize = PAGE_SIZE,
): Promise<number> {
  let total = 0;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) throw new Error(`Paged read failed at row ${from}: ${error.message}`);
    const rows = data ?? [];
    if (rows.length > 0) await onPage(rows);
    total += rows.length;
    if (rows.length < pageSize) return total;
  }
}

export async function readAll<T>(page: (from: number, to: number) => PageResult<T>, pageSize = PAGE_SIZE): Promise<T[]> {
  const out: T[] = [];
  await eachPage(page, async (rows) => { out.push(...rows); }, pageSize);
  return out;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
