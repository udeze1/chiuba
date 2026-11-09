// ── Two credentials, one place for their rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// Founder decision (2026-11-09): the LOGIN PIN is 6 digits; the TRANSACTION PIN is a separate 4-digit secret. Existing Login PINs are 4 digits and stay valid until their owner upgrades (the
// length is recorded per account in account_pins.pin_length). Nothing here ever relates one credential to the other, and the Transaction PIN is stored, hashed (in its own domain), locked and
// reset independently of the Login PIN.
export const LOGIN_PIN_LENGTH = 6;
export const LEGACY_LOGIN_PIN_LENGTH = 4;
export const TRANSACTION_PIN_LENGTH = 4;

/** A Login PIN as typed for an EXISTING account: 4 digits (legacy) or 6 digits. Which one is right for the account is checked against its recorded length. */
export const isLoginPinShape = (pin: unknown): pin is string => typeof pin === "string" && /^(\d{4}|\d{6})$/.test(pin);
export const isTransactionPinShape = (pin: unknown): pin is string => typeof pin === "string" && /^\d{4}$/.test(pin);

/** Why a PIN is too guessable to accept as a NEW credential (null = acceptable). Small and explainable to a customer, not a big blacklist. */
export function weakPinReason(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return "format";
  if (/^(\d)\1+$/.test(pin)) return "the same digit repeated";
  const d = [...pin].map(Number);
  const step = d[1] - d[0];
  if ((step === 1 || step === -1) && d.every((v, i) => i === 0 || v - d[i - 1] === step)) return "a straight run of digits";
  for (const period of [2, 3]) if (pin.length % period === 0 && pin.length > period && pin === pin.slice(0, period).repeat(pin.length / period)) return "a repeating pattern";
  const COMMON4 = ["2580", "0852", "1004", "1212", "1122", "6969", "1010", "2000"];
  if (pin.length === 4 && (COMMON4.includes(pin) || (Number(pin) >= 1950 && Number(pin) <= 2035))) return "a common or year-like PIN";
  if (pin.length === 6 && ["112233", "123123", "121212", "696969", "159753", "789456", "101010", "520520"].includes(pin)) return "a common PIN";
  return null;
}
export const isAcceptableNewLoginPin = (pin: unknown): pin is string => typeof pin === "string" && /^\d{6}$/.test(pin) && weakPinReason(pin) === null;
export const isAcceptableNewTransactionPin = (pin: unknown): pin is string => typeof pin === "string" && /^\d{4}$/.test(pin) && weakPinReason(pin) === null;

/**
 * A new Transaction PIN must not be the Login PIN, nor sit inside it (any contiguous four digits of a 6-digit Login PIN), nor be the legacy 4-digit Login PIN. Needs the Login PIN in plain
 * text, which the server only ever has for the moment of the request (the customer retypes it when creating the Transaction PIN).
 */
export function transactionPinConflictsWithLoginPin(transactionPin: string, loginPin: string): boolean {
  return loginPin.includes(transactionPin);               // equal, or ANY contiguous portion: first, middle or last four digits of a 6-digit PIN
}

/** Every contiguous 4-digit portion of a Login PIN (three for a 6-digit PIN, the PIN itself for a legacy 4-digit one). */
export function loginPinWindows(loginPin: string): string[] {
  if (loginPin.length <= 4) return [loginPin];
  const out: string[] = []; for (let i = 0; i + 4 <= loginPin.length; i++) out.push(loginPin.slice(i, i + 4)); return out;
}
