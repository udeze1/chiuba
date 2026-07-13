import { useState, type FormEvent } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";

export function SeedGroupModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [leaderUserId, setLeaderUserId] = useState("");
  const [name, setName] = useState("");
  const [contributionAmount, setContributionAmount] = useState("");
  const [frequency, setFrequency] = useState("weekly");
  const [maxMembers, setMaxMembers] = useState("5");
  const [startDate, setStartDate] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest("/admin/groups/create-seeded", {
        method: "POST",
        body: {
          leaderUserId: leaderUserId.trim(),
          name: name.trim(),
          contributionAmount: Number(contributionAmount),
          frequency,
          maxMembers: Number(maxMembers),
          startDate,
        },
      });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't seed this group.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-lg font-bold text-chiuba-text">Seed a Group</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
        </div>
        <p className="text-xs text-chiuba-text-secondary mb-4">
          Creates a group on behalf of a user, bypassing the trust-score gate on self-serve creation.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <Field label="Leader user ID (UUID)">
            <input required value={leaderUserId} onChange={(e) => setLeaderUserId(e.target.value)} className={inputClass} placeholder="the user who becomes leader" />
          </Field>
          <Field label="Group name">
            <input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Contribution (₦)">
              <input required type="number" min={100} value={contributionAmount} onChange={(e) => setContributionAmount(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Frequency">
              <select value={frequency} onChange={(e) => setFrequency(e.target.value)} className={inputClass}>
                <option value="weekly">Weekly</option>
                <option value="biweekly">Biweekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Max members">
              <input required type="number" min={2} max={100} value={maxMembers} onChange={(e) => setMaxMembers(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Start date">
              <input required type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputClass} />
            </Field>
          </div>

          {error && <div className="rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{error}</div>}

          <div className="flex gap-2 pt-2">
            <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text-secondary py-2.5">
              Cancel
            </button>
            <button type="submit" disabled={submitting} className="flex-1 rounded-xl bg-chiuba-green text-white text-sm font-bold py-2.5 disabled:opacity-60">
              {submitting ? "Seeding…" : "Seed Group"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const inputClass = "w-full rounded-lg border border-chiuba-green-border bg-chiuba-green-light px-3 py-2 text-sm font-medium text-chiuba-text outline-none focus:border-chiuba-green";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold text-chiuba-text-secondary mb-1">{label}</span>
      {children}
    </label>
  );
}
