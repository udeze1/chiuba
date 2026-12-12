import { apiRequest, ApiError } from "./apiClient";
import { establishServerPin, outcomeOfReplacement, type PinApi, type PinCallResult } from "./pinFlow";
import { buildDeviceProof } from "./deviceKey";
import { getSession } from "./session";

// Binds the PIN logic in pinFlow.ts to the real API client. The PIN travels over TLS to the server, which stores only a salted, peppered scrypt verifier (never the PIN).
const call: PinApi = async (path, body): Promise<PinCallResult> => {
  try {
    const r = await apiRequest<{ pinVersion?: number; pinLength?: number; upgradeRequired?: boolean }>(path, { method: "POST", body });
    return { ok: true, pinVersion: typeof r.pinVersion === "number" ? r.pinVersion : 0, pinLength: r.pinLength, upgradeRequired: r.upgradeRequired };
  } catch (err) {
    if (err instanceof ApiError) return { ok: false, code: err.code ?? `HTTP_${err.status}`, message: err.message };
    return { ok: false, code: "NETWORK", message: "We couldn't reach Chiuba. Check your connection and try again." };
  }
};

export const proveAccountPin = (pin: string, localVerified: boolean) => establishServerPin(pin, { localVerified }, call);

/** G1 Option B: this phone holds a fresh phone code but is not the bound phone. It proves the Login PIN with a signed proof naming this account; only then does the server replace the bound phone. */
export async function replaceDeviceWithPin(pin: string): Promise<ReturnType<typeof outcomeOfReplacement>> {
  try {
    const session = await getSession();
    if (!session) return { kind: "needs_reset", message: "Please sign in again." };
    const device = await buildDeviceProof(`replace:${session.userId}`);
    const r = await apiRequest<{ pinVersion?: number; newDeviceRestrictedUntil?: string | null }>("/auth/device-replacement/replace", { method: "POST", body: { pin, device } });
    return outcomeOfReplacement({ ok: true, pinVersion: typeof r.pinVersion === "number" ? r.pinVersion : 0, newDeviceRestrictedUntil: r.newDeviceRestrictedUntil ?? null });
  } catch (err) {
    if (err instanceof ApiError) return outcomeOfReplacement({ ok: false, code: err.code ?? `HTTP_${err.status}`, message: err.message });
    return outcomeOfReplacement({ ok: false, code: "NETWORK", message: "We couldn't reach Chiuba. Check your connection and try again." });
  }
}

export async function changeAccountPin(currentPin: string, newPin: string): Promise<PinCallResult> { return call("/auth/pin/change", { currentPin, newPin }); }
export async function resetAccountPin(newPin: string): Promise<PinCallResult> { return call("/auth/pin/reset", { newPin }); }

/** A customer on a legacy 4-digit Login PIN chooses a 6-digit one (the current PIN is verified by the server first). */
export async function upgradeLoginPin(currentPin: string, newPin: string): Promise<PinCallResult> { return call("/auth/pin/upgrade", { currentPin, newPin }); }
