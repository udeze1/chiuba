// Safety net for logs: secrets, tokens, OTPs, PINs and card data must never reach a log line, whoever wrote the call.
// The code does not log them today (checked: no log call prints a request body, a header or an OTP), so this is defence in
// depth against the next careless `logger.info("...", { body })` or a library error that echoes a credential.
//
// Two rules, both deliberately on the side of over-redacting (a blanked log field costs nothing; a leaked key costs a rotation):
//   1. a context key whose NAME says it is sensitive has its value replaced, whatever the value is;
//   2. a string that LOOKS like a credential (JWT, bearer token, Supabase secret key, a long private-key block) is masked
//      wherever it appears, including inside an error message.
// It never throws and never mutates its input.

const REDACTED = "[REDACTED]";

// Key names (case-insensitive, after removing separators) that mean "do not log the value".
// Longer credential words match as a SUFFIX (userPassword, pushToken, webhookSignature, mockOtp, newPin...); short ambiguous ones
// must match the WHOLE key, so a key such as "running" or "company" is not blanked by accident.
const SENSITIVE_SUFFIX = /(password|passcode|secret|authorization|cookie|apikey|privatekey|servicerole|token|bearer|jwt|signature|otp|pin|pinhash|pincode|cardnumber|bvnhash|ninhash|encryptionkey|rawbody)$/i;
const SENSITIVE_EXACT  = /^(pass|bvn|nin|pan|cvv|cvc|key|keys|tokens)$/i;
const isSensitiveKey = (key: string) => { const k = normalise(key); return SENSITIVE_EXACT.test(k) || SENSITIVE_SUFFIX.test(k); };

const PATTERNS: Array<[RegExp, string]> = [
  [/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[REDACTED_JWT]"],                 // JWT (Supabase keys and user tokens)
  [/\b[Bb]earer\s+[A-Za-z0-9._~+/=-]{12,}/g, "Bearer [REDACTED]"],                                       // Authorization header values
  [/\bsb_(secret|publishable)_[A-Za-z0-9_-]{8,}/g, "[REDACTED_SUPABASE_KEY]"],                            // new-style Supabase keys
  [/\bsbp_[A-Za-z0-9]{20,}/g, "[REDACTED_SUPABASE_TOKEN]"],                                              // Supabase personal access tokens
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED_PRIVATE_KEY]"],
  [/\b(password|passcode|secret|api[_-]?key|token|otp|pin)\s*[=:]\s*["']?[^\s"',;}&]{4,}/gi, "$1=[REDACTED]"], // key=value text
];

export function redactText(text: string): string {
  let out = text;
  for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
  return out;
}

const normalise = (key: string) => key.replace(/[^A-Za-z0-9]/g, "");

export function redactValue(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === "string") return redactText(value);
  if (value === null || typeof value !== "object") return value;
  if (depth >= 5) return "[TRUNCATED]";
  if (seen.has(value as object)) return "[CIRCULAR]";
  seen.add(value as object);

  if (value instanceof Error) {
    return { name: value.name, message: redactText(value.message), stack: value.stack ? redactText(value.stack) : undefined };
  }
  if (Array.isArray(value)) return value.slice(0, 50).map(v => redactValue(v, depth + 1, seen));

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = isSensitiveKey(k) ? REDACTED : redactValue(v, depth + 1, seen);
  }
  return out;
}

export function redactContext(context: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!context) return context;
  try { return redactValue(context) as Record<string, unknown>; }
  catch { return { redaction: "failed: context omitted" }; }
}
