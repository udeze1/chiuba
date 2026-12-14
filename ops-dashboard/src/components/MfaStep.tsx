import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";
import { saveSession, clearSession } from "../lib/session";
import { useAuth } from "../context/AuthContext";

type Status = { required: boolean; sessionVerified: boolean; enrolled: boolean; factors: { id: string; status: string }[] };
type Enroll = { factorId: string; qrCode: string; secret: string };

// Second step of sign-in. First-time admins scan a QR code with an authenticator
// app (Google Authenticator, Authy, 1Password, ...); everyone after that just
// types the 6-digit code. The server never sees the secret again after this.
export function MfaStep() {
  const { completeMfa, logout } = useAuth();
  const [status, setStatus] = useState<Status | null>(null);
  const [enroll, setEnroll] = useState<Enroll | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const s = await apiRequest<Status>("/admin-mfa/status");
        setStatus(s);
        if (!s.enrolled) setEnroll(await apiRequest<Enroll>("/admin-mfa/enroll", { method: "POST" }));
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "Could not start two-step verification.");
      }
    })();
  }, []);

  const factorId = enroll?.factorId ?? status?.factors.find((f) => f.status === "verified")?.id;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!factorId) return;
    setBusy(true); setError(null);
    try {
      const r = await apiRequest<{ accessToken: string; refreshToken: string }>("/admin-mfa/verify", { method: "POST", body: { factorId, code } });
      saveSession(r.accessToken, r.refreshToken);
      completeMfa();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That code was not accepted.");
      setCode("");
    } finally { setBusy(false); }
  }

  return (
    <div className="bg-white rounded-2xl border border-chiuba-green-border p-6 shadow-sm">
      <h2 className="text-lg font-bold text-chiuba-text mb-1">{status && !status.enrolled ? "Set up two-step verification" : "Two-step verification"}</h2>
      {status && !status.enrolled ? (
        <p className="text-sm text-chiuba-text-secondary mb-4">Scan this code with an authenticator app, then enter the 6-digit code it shows.</p>
      ) : (
        <p className="text-sm text-chiuba-text-secondary mb-4">Enter the 6-digit code from your authenticator app.</p>
      )}
      {enroll && (
        <div className="mb-4 flex flex-col items-center">
          <img src={enroll.qrCode} alt="Authenticator QR code" className="h-44 w-44" />
          <div className="mt-2 text-xs text-chiuba-text-secondary">Cannot scan? Enter this key: <span className="font-mono text-chiuba-text break-all">{enroll.secret}</span></div>
        </div>
      )}
      <form onSubmit={submit}>
        <input
          inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          className="w-full rounded-xl border border-chiuba-green-border bg-chiuba-green-light px-4 py-3 text-center text-2xl tracking-[0.5em] font-bold text-chiuba-text outline-none focus:border-chiuba-green"
          placeholder="••••••" aria-label="6-digit code"
        />
        {error && <div className="mt-3 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-2.5 text-sm text-chiuba-red font-medium">{error}</div>}
        <button type="submit" disabled={busy || code.length !== 6 || !factorId} className="mt-4 w-full rounded-xl bg-chiuba-green text-white font-bold py-3 hover:bg-green-600 transition-colors disabled:opacity-60">
          {busy ? "Checking…" : "Verify and continue"}
        </button>
      </form>
      <button onClick={() => { clearSession(); logout(); }} className="mt-3 w-full text-sm font-semibold text-chiuba-text-secondary">Cancel and sign out</button>
    </div>
  );
}
