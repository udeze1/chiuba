import { createContext, useContext, useState, type ReactNode } from "react";
import { apiRequest, ApiError } from "../lib/apiClient";
import { getToken, saveSession, clearSession } from "../lib/session";

type AuthContextValue = {
  isAuthenticated: boolean;
  loading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState(!!getToken());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function login(email: string, password: string) {
    setLoading(true);
    setError(null);
    try {
      const loginRes = await apiRequest<{ token: string; refreshToken: string }>("/auth/login", {
        method: "POST",
        auth: false,
        body: { email, password },
      });
      saveSession(loginRes.token, loginRes.refreshToken);

      // Confirm this account actually has admin access before treating login as successful —
      // /auth/login succeeds for ANY CHiUBA user, admin or not.
      try {
        await apiRequest("/admin/groups?limit=1");
      } catch (adminErr) {
        clearSession();
        if (adminErr instanceof ApiError && adminErr.status === 403) {
          throw new Error("This account doesn't have Ops Dashboard access.");
        }
        throw adminErr;
      }

      setIsAuthenticated(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Login failed";
      setError(message);
      throw err;
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    clearSession();
    setIsAuthenticated(false);
  }

  return (
    <AuthContext.Provider value={{ isAuthenticated, loading, error, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
