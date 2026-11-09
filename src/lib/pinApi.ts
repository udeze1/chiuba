import { apiRequest, ApiError } from "./apiClient";
import { establishServerPin, type PinApi, type PinCallResult } from "./pinFlow";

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

export async function changeAccountPin(currentPin: string, newPin: string): Promise<PinCallResult> { return call("/auth/pin/change", { currentPin, newPin }); }
export async function resetAccountPin(newPin: string): Promise<PinCallResult> { return call("/auth/pin/reset", { newPin }); }

/** A customer on a legacy 4-digit Login PIN chooses a 6-digit one (the current PIN is verified by the server first). */
export async function upgradeLoginPin(currentPin: string, newPin: string): Promise<PinCallResult> { return call("/auth/pin/upgrade", { currentPin, newPin }); }
