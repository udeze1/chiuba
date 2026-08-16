import { useState } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";

// Reused for both leader designation and member linking
// (docs/MIGRATION_ADMIN_WORKFLOW.md Steps 2/10) — deliberately built on the
// existing GET /admin/users?search= endpoint (admin.ts, searches
// full_name/phone_number, already returns kyc_status) rather than a new
// backend route. This is also what makes "designate the leader" impossible
// to satisfy with free text: the admin can only ever pick from real search
// results carrying a real user_id, never type one in.

type UserResult = {
  user_id: string;
  full_name: string;
  phone_number: string;
  kyc_status: string;
  account_status: string;
};

export function UserSearchPicker({
  placeholder,
  onPick,
}: {
  placeholder: string;
  onPick: (user: UserResult) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    if (!query.trim()) return;
    setSearching(true);
    setError(null);
    try {
      const res = await apiRequest<{ users: UserResult[] }>(`/admin/users?search=${encodeURIComponent(query.trim())}&limit=8`);
      setResults(res.users);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <div>
      <div className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && search()}
          placeholder={placeholder}
          className="flex-1 rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm font-medium text-chiuba-text outline-none focus:border-chiuba-green"
        />
        <button
          onClick={search}
          disabled={searching}
          className="rounded-lg bg-chiuba-text text-white text-sm font-semibold px-3 py-2 disabled:opacity-60"
        >
          {searching ? "…" : "Search"}
        </button>
      </div>
      {error && <div className="mt-2 text-xs text-chiuba-red font-medium">{error}</div>}
      {results && (
        results.length === 0 ? (
          <div className="mt-2 text-xs text-chiuba-text-secondary">
            No CHiUBA user found — this person needs to register in the app first.
          </div>
        ) : (
          <div className="mt-2 rounded-lg border border-gray-100 divide-y divide-gray-100 overflow-hidden">
            {results.map((u) => (
              <button
                key={u.user_id}
                onClick={() => { onPick(u); setResults(null); setQuery(""); }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-chiuba-green-light/50 transition-colors flex items-center justify-between"
              >
                <span>
                  <span className="font-semibold text-chiuba-text">{u.full_name}</span>
                  <span className="text-chiuba-text-secondary"> · {u.phone_number}</span>
                </span>
                <span className={`text-xs font-bold ${u.kyc_status === "tier1_verified" ? "text-chiuba-green-dark" : "text-amber-600"}`}>
                  {u.kyc_status === "tier1_verified" ? "KYC verified" : "KYC not verified"}
                </span>
              </button>
            ))}
          </div>
        )
      )}
    </div>
  );
}
