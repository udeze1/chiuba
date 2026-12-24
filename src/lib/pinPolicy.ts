import { useEffect, useState } from "react";
import { getLocalPinLength } from "./session";

// The phone's side of the two-credential rules (the SERVER is the authority; this is for clear, early feedback and for how many digits to ask for).
//   Login PIN: 6 digits. Customers who set a PIN before this change keep a 4-digit Login PIN until they upgrade (their phone remembers which).
//   Transaction PIN: 4 digits, a separate secret, created at the first payment.
export const LOGIN_PIN_LENGTH = 6;
export const LEGACY_LOGIN_PIN_LENGTH = 4;
export const TRANSACTION_PIN_LENGTH = 4;

/** How many digits THIS customer's current Login PIN has (4 = legacy, 6). Starts at 4 until the phone has been asked; use for screens that CHECK an existing PIN. */
export function usePinLength(): number {
  const [length, setLength] = useState<number>(LEGACY_LOGIN_PIN_LENGTH);
  useEffect(() => { let alive = true; getLocalPinLength().then(n => { if (alive) setLength(n); }).catch(() => undefined); return () => { alive = false; }; }, []);
  return length;
}

/** Same rule as the server (backend/src/lib/pinPolicy.ts weakPinReason): why a PIN is too easy to guess, or null. */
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
export const weakPinMessage = (pin: string): string | null => { const r = weakPinReason(pin); return r ? `That PIN is too easy to guess (${r}). Please choose another.` : null; };
