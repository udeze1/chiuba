// ── Mock OTP gate ─────────────────────────────────────────────────────────────
// The hardcoded OTP 000000, the `mockOtp` hint in /request-otp's response, and
// the auto-confirmation of phone/email at registration are DEVELOPMENT
// conveniences only. They must be impossible to switch on in sandbox, staging
// or production — by accident, by typo, or by a missing variable.
//
// This replaces the old gate (`VFD_MOCK_MODE === "true" || NODE_ENV !==
// "production"`), which turned the bypass ON for every environment that wasn't
// literally NODE_ENV=production (staging, sandbox, a typo, an unset variable)
// and for anyone who set VFD_MOCK_MODE=true — a payment-provider switch that
// has nothing to do with authentication.
//
// The bypass is on only when ALL THREE hold, each an exact string match:
//   OTP_MOCK_MODE=true      an explicit, dedicated opt-in (never defaulted)
//   APP_ENV=development     the deployment says it is development
//   NODE_ENV!=production    belt and braces
// Anything else — missing, empty, different case, a typo, a conflicting value —
// leaves it OFF (fail closed). VFD_MOCK_MODE has no influence on it.
// validateEnv() additionally refuses to boot a misconfigured deployment.

export const MOCK_OTP_CODE = "000000";

const KNOWN_APP_ENVS = ["development", "sandbox", "staging", "production"];

export function isMockOtpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.OTP_MOCK_MODE === "true" && env.APP_ENV === "development" && env.NODE_ENV !== "production";
}

// Returns a human-readable problem if the OTP-related environment is
// misconfigured or ambiguous, else null. Used by validateEnv() at boot.
export function otpModeConfigError(env: NodeJS.ProcessEnv = process.env): string | null {
  const flag = env.OTP_MOCK_MODE;
  const appEnv = env.APP_ENV;
  const flagSet = flag !== undefined && flag !== "";
  const appEnvSet = appEnv !== undefined && appEnv !== "";

  if (flagSet && flag !== "true" && flag !== "false") {
    return `OTP_MOCK_MODE must be exactly "true" or "false" (got "${flag}")`;
  }
  if (appEnvSet && !KNOWN_APP_ENVS.includes(appEnv as string)) {
    return `APP_ENV must be exactly one of ${KNOWN_APP_ENVS.join(", ")} (got "${appEnv}")`;
  }
  if (flag === "true" && env.NODE_ENV === "production") {
    return `OTP_MOCK_MODE=true is never permitted when NODE_ENV=production`;
  }
  if (flag === "true" && appEnv !== "development") {
    return `OTP_MOCK_MODE=true is only permitted with APP_ENV=development (APP_ENV is ${appEnvSet ? `"${appEnv}"` : "missing"})`;
  }
  if (env.NODE_ENV === "production" && appEnvSet && appEnv !== "production") {
    return `NODE_ENV=production conflicts with APP_ENV="${appEnv}"`;
  }
  return null;
}
