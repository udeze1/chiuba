import { API_BASE_URL } from "./apiConfig";
import { getToken, getRefreshToken, updateToken, clearSession } from "./session";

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
  auth?: boolean; // defaults to true — set false for /auth/login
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
      }).catch(() => null) as { token: string } | null;

      if (!refreshed) {
        clearSession();
        throw err;
      }

      updateToken(refreshed.token);
      return (await rawRequest(path, options, refreshed.token)) as T;
    }
    throw err;
  }
}
