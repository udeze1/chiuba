import { useState, type FormEvent } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";

// Step 1-2 of docs/MIGRATION_ADMIN_WORKFLOW.md — group basics only. Every
// field here is the migration's own claimed history (contribution amount,
// how many external cycles already completed) — never CHiUBA-computed
// state, which doesn't exist until activation. Deliberately modeled on
// SeedGroupModal.tsx's exact shape/styling — the direct precedent for an
// admin-privileged group-creation form in this app.
export function StartMigrationModal({ onClose, onCreated }: { onClose: () => void; onCreated: (checkpointId: string) => void }) {
  const [name, setName] = useState("");
  const [contributionAmount, setContributionAmount] = useState("");
  const [contributionFrequency, setContributionFrequency] = useState("monthly");
  const [totalMembers, setTotalMembers] = useState("");
  const [externalStartDate, setExternalStartDate] = useState("");
  const [externalCycleCountCompleted, setExternalCycleCountCompleted] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ checkpointId: string }>("/admin/groups/migrate/checkpoint", {
        method: "POST",
        body: {
          name: name.trim(),
          contributionAmount: Number(contributionAmount),
          contributionFrequency,
          totalMembers: Number(totalMembers),
          externalStartDate: externalStartDate || null,
          externalCycleCountCompleted: Number(externalCycleCountCompleted),
          idempotencyKey: `ops-${crypto.randomUUID()}`,
        },
      });
      onCreated(res.checkpointId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start this migration.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-lg font-bold text-chiuba-text">Start a Migration</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
        </div>
        <p className="text-xs text-chiuba-text-secondary mb-4">
          Enter the real-world group's basic information. You'll add members, the leader, and historical positions next.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <Field label="Group name">
            <input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="e.g. Adaeze's Market Traders Ajo" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Contribution (₦, min 500)">
              <input required type="number" min={500} value={contributionAmount} onChange={(e) => setContributionAmount(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Frequency">
              <select value={contributionFrequency} onChange={(e) => setContributionFrequency(e.target.value)} className={inputClass}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="biweekly">Biweekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Total members (5-20)">
              <input required type="number" min={5} max={20} value={totalMembers} onChange={(e) => setTotalMembers(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Real-world start date">
              <input type="date" value={externalStartDate} onChange={(e) => setExternalStartDate(e.target.value)} className={inputClass} />
            </Field>
          </div>
          <Field label="How many rotation cycles have already completed offline?">
            <input required type="number" min={0} value={externalCycleCountCompleted} onChange={(e) => setExternalCycleCountCompleted(e.target.value)} className={inputClass} />
          </Field>

          {error && <div className="rounded-lg bg-chiuba-red-light border border-red-200 px-3 py-2 text-xs text-chiuba-red font-medium">{error}</div>}

          <div className="flex gap-2 pt-2">
            <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text-secondary py-2.5">
              Cancel
            </button>
            <button type="submit" disabled={submitting} className="flex-1 rounded-xl bg-chiuba-green text-white text-sm font-bold py-2.5 disabled:opacity-60">
              {submitting ? "Starting…" : "Start Migration"}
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
