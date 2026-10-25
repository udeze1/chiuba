import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { MfaStep } from "../components/MfaStep";
import { useEffect } from "react";

export function LoginPage() {
  const { login, loading, error, mfaPending, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // Second factor finished (or no second factor needed): go to the dashboard.
  useEffect(() => { if (isAuthenticated) navigate("/", { replace: true }); }, [isAuthenticated, navigate]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await login(email, password);
    } catch {
      // error is surfaced via useAuth().error
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <div className="h-14 w-14 rounded-2xl bg-chiuba-green flex items-center justify-center shadow-lg shadow-chiuba-green/30 mb-4">
            <span className="text-white text-2xl font-extrabold">C</span>
          </div>
          <h1 className="text-xl font-bold text-chiuba-text">CHiUBA Ops Dashboard</h1>
          <p className="text-sm text-chiuba-text-secondary mt-1">Internal operations access only</p>
        </div>

        {mfaPending ? <MfaStep /> : (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl border border-chiuba-green-border p-6 shadow-sm"
        >
          <div className="mb-4">
            <label className="block text-sm font-semibold text-chiuba-text-secondary mb-1.5">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-chiuba-green-border bg-chiuba-green-light px-4 py-3 text-chiuba-text font-medium outline-none focus:border-chiuba-green transition-colors"
              placeholder="you@chiuba.local"
            />
          </div>
          <div className="mb-5">
            <label className="block text-sm font-semibold text-chiuba-text-secondary mb-1.5">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-chiuba-green-border bg-chiuba-green-light px-4 py-3 text-chiuba-text font-medium outline-none focus:border-chiuba-green transition-colors"
              placeholder="••••••••"
            />
          </div>

          {error && (
            <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-2.5 text-sm text-chiuba-red font-medium">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-chiuba-green text-white font-bold py-3 hover:bg-green-600 transition-colors disabled:opacity-60"
          >
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </form>
        )}
      </div>
    </div>
  );
}
