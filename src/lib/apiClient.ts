import { API_BASE_URL } from "./apiConfig";
import { getSession, updateTokens, clearSession, clearSessionKeepingPin } from "./session";
import { requiresDeviceSignature } from "./requestSigningPolicy";
import { emitSessionEnded, emitPinRequired } from "./authEvents";
import { isPinGateError } from "./pinFlow";

export class ApiError extends Error {
  status: number;
  code?: string; // machine-readable reason from the backend (e.g. NEW_DEVICE_VERIFICATION_REQUIRED), when it sends one
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: boolean; // defaults to true — set false for /auth/register, /login, etc.
  headers?: Record<string, string>; // extra request headers (the payment authorisation header)
  /** A customer-initiated payment: the customer approves it first (Transaction PIN / biometric); the request is sent only afterwards, carrying the approval. Throws AuthorisationCancelled if they back out. */
  authorise?: { purpose: "transfer" | "withdraw" | "airtime" | "data" | "bill" | "airtime_schedule"; title: string; amountLabel: string; subtitle?: string };
};

async function rawRequest(path: string, options: RequestOptions, token?: string, forceSign = false) {
  const method = options.method ?? "GET";
  const bodyText = options.body !== undefined ? JSON.stringify(options.body) : undefined;

  // CBN device binding: money-movement requests carry a device signature over
  // the exact bytes sent. Signed freshly on EVERY send (each attempt needs its
  // own single-use challenge), so a retry after a token refresh is re-signed.
  // Imported lazily: deviceKey.ts itself uses apiRequest for the challenge.
  let signatureHeaders: Record<string, string> = {};
  if (token && (forceSign || requiresDeviceSignature(method, path))) {
    const { signRequestHeaders } = await import("./deviceKey");
    signatureHeaders = await signRequestHeaders(method, path, bodyText ?? "");
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
      ...signatureHeaders,
    },
    body: bodyText,
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    if (isPinGateError(res.status, data.code)) emitPinRequired();      // the account PIN must be proven (or set up) first: the app opens the PIN screen
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`, typeof data.code === "string" ? data.code : undefined);
  }
  return data;
}

// Sends once; if the backend asks for (or rejects) the device signature in a way
// a fresh signature fixes, signs and retries exactly once. Safe for payments:
// the signature check runs before the route handler, so a refused request never
// executed — and a retry carries the same idempotency key anyway.
//   DEVICE_SIGNATURE_REQUIRED  the server wanted a signature client policy didn't predict
//   DEVICE_SIGNATURE_EXPIRED   the challenge aged out (slow network)
//   DEVICE_SIGNATURE_REPLAY    the challenge was already used (duplicate delivery)
async function sendWithSignatureRecovery(path: string, options: RequestOptions, token: string): Promise<unknown> {
  try {
    return await rawRequest(path, options, token);
  } catch (err) {
    const recoverable = err instanceof ApiError && err.status === 403 &&
      (err.code === "DEVICE_SIGNATURE_REQUIRED" || err.code === "DEVICE_SIGNATURE_EXPIRED" || err.code === "DEVICE_SIGNATURE_REPLAY");
    if (!recoverable) throw err;
    return rawRequest(path, options, token, true);
  }
}

// One retry after a silent token refresh on 401 — everything else (network
// errors, 4xx/5xx) surfaces as ApiError for the caller to handle.
export async function apiRequest<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  if (options.authorise) {
    const { authoriseTransaction } = await import("./transactionAuth");           // lazy: the approval UI sits above the API client
    const approval = await authoriseTransaction({ ...options.authorise, body: options.body as { amount: number; idempotencyKey: string } });
    options = { ...options, authorise: undefined, headers: { ...(options.headers ?? {}), ...approval.headers } };
  }
  const needsAuth = options.auth ?? true;

  if (!needsAuth) {
    return rawRequest(path, options) as Promise<T>;
  }

  const session = await getSession();
  if (!session) {
    throw new ApiError(401, "Not signed in");
  }

  try {
    return (await sendWithSignatureRecovery(path, options, session.accessToken)) as T;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      const refreshed = await apiRequest<{ token: string; refreshToken: string }>("/auth/refresh", {
        method: "POST",
        body: { refreshToken: session.refreshToken },
        auth: false,
      }).catch(() => null);

      if (!refreshed) {
        await clearSessionKeepingPin();      // an expired/unrefreshable session: sign in again with a code, keep this phone's PIN (nothing about the device changed)
        emitSessionEnded();
        throw err;
      }

      await updateTokens(refreshed.token, refreshed.refreshToken);
      try {
        return (await sendWithSignatureRecovery(path, options, refreshed.token)) as T;
      } catch (retryErr) {
        // A brand-new token still refused with 401 means the session itself was
        // ended server-side (e.g. revoked) — not something another refresh fixes.
        if (retryErr instanceof ApiError && retryErr.status === 401) {
          await clearSession();
          emitSessionEnded();
        }
        throw retryErr;
      }
    }
    throw err;
  }
}
