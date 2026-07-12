import { API_BASE_URL } from "./apiConfig";
import { getSession, updateTokens, clearSession } from "./session";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: boolean; // defaults to true — set false for /auth/register, /login, etc.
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
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

// One retry after a silent token refresh on 401 — everything else (network
// errors, 4xx/5xx) surfaces as ApiError for the caller to handle.
export async function apiRequest<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const needsAuth = options.auth ?? true;

  if (!needsAuth) {
    return rawRequest(path, options) as Promise<T>;
  }

  const session = await getSession();
  if (!session) {
    throw new ApiError(401, "Not signed in");
  }

  try {
    return (await rawRequest(path, options, session.accessToken)) as T;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      const refreshed = await apiRequest<{ token: string; refreshToken: string }>("/auth/refresh", {
        method: "POST",
        body: { refreshToken: session.refreshToken },
        auth: false,
      }).catch(() => null);

      if (!refreshed) {
        await clearSession();
        throw err;
      }

      await updateTokens(refreshed.token, refreshed.refreshToken);
      return (await rawRequest(path, options, refreshed.token)) as T;
    }
    throw err;
  }
}
