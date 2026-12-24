import { API_BASE_URL } from "./apiConfig";
import { getToken, getRefreshToken, updateToken, saveSession, clearSession } from "./session";

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: boolean; // defaults to true — set false for /auth/login
  // The sign-in check handles "second factor required" itself; every other call is sent back to sign-in.
  handleMfaRequired?: boolean;
};

async function rawRequest(path: string, options: RequestOptions, token?: string) {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`, data);
  }
  // FG-15: an unrecorded view is stated to the operator, never left silent
  if (data.auditRecorded === false && typeof data.auditWarning === "string" && typeof window !== "undefined") window.alert(data.auditWarning);
  return data;
}

// One retry after a silent token refresh on 401 — same pattern as the mobile app's client.
export async function apiRequest<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const needsAuth = options.auth ?? true;

  if (!needsAuth) {
    return rawRequest(path, options) as Promise<T>;
  }

  const token = getToken();
  if (!token) {
    throw new ApiError(401, "Not signed in");
  }

  try {
    return (await rawRequest(path, options, token)) as T;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      const refreshToken = getRefreshToken();
      if (!refreshToken) {
        clearSession();
        throw err;
      }

      const refreshed = await rawRequest("/auth/refresh", {
        method: "POST",
        body: { refreshToken },
        auth: false,
      }).catch(() => null) as { token: string; refreshToken?: string } | null;

      if (!refreshed) {
        clearSession();
        throw err;
      }

      // Supabase rotates the refresh token on every use; keep the new one, or the
      // next refresh (about an hour later) fails and signs the admin out.
      if (refreshed.refreshToken) saveSession(refreshed.token, refreshed.refreshToken);
      else updateToken(refreshed.token);
      return (await rawRequest(path, options, refreshed.token)) as T;
    }
    if (options.handleMfaRequired !== false && err instanceof ApiError && err.status === 403 && err.data.mfaRequired) {
      clearSession();
      window.location.assign("/login");
    }
    throw err;
  }
}

// Stage 3 (Batch 4): sensitive files (identity documents, ticket attachments) are released only by the backend, after a written reason, and are never given to the browser as a storage URL.
// The tab is opened first (a popup after an await is blocked), then filled with the returned bytes as a temporary in-memory object URL.
export async function openProtectedFile(path: string, reason: string): Promise<void> {
  const token = getToken();
  if (!token) throw new ApiError(401, "Not signed in");
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) {
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try { data = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
      throw new ApiError(res.status, (data.error as string) ?? `Request failed (${res.status})`, data);
    }
    const url = URL.createObjectURL(await res.blob());
    if (tab) tab.location.href = url; else window.location.assign(url);
    window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (err) {
    tab?.close();
    throw err;
  }
}
