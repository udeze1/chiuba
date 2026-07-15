import crypto from "crypto";

// Unambiguous alphabet — no 0/O or 1/I, so a code read aloud or hand-copied
// from a screenshot can't be misread into an invalid one.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// Cryptographically random, not Math.random() — these codes grant group access
// or attribute referrals, so guessability is a real security property, not cosmetic.
export function generateSecureCode(length = 8): string {
  const bytes = crypto.randomBytes(length);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return code;
}

// Retries on collision — codes are looked up with `.single()` elsewhere, so a
// duplicate is a correctness bug, not just a security nit.
export async function generateUniqueCode(
  checkExists: (code: string) => Promise<boolean>,
  length = 8,
  maxAttempts = 5
): Promise<string> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const code = generateSecureCode(length);
    if (!(await checkExists(code))) return code;
  }
  throw new Error(`Failed to generate a unique ${length}-char code after ${maxAttempts} attempts`);
}
