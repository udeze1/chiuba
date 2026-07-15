import crypto from "crypto";

// Generated statements sit in Supabase Storage only briefly (expires_at is a
// few days out), but CLAUDE.md §"Encrypt generated files" applies regardless
// of how short-lived they are — a bucket misconfiguration or leaked signed
// URL should never expose a readable financial document. AES-256-GCM with a
// server-held key (never sent to the client) that's supplied and decrypted
// only by our own authenticated download route.

const ALGORITHM = "aes-256-gcm";

function getKey(): Buffer {
  const hex = process.env.STATEMENT_ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error("STATEMENT_ENCRYPTION_KEY missing or not a 32-byte hex string");
  }
  return Buffer.from(hex, "hex");
}

export function encryptBuffer(data: Buffer): { ciphertext: Buffer; iv: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Store iv + authTag alongside the ciphertext (both needed to decrypt) —
  // packed as base64(iv):base64(authTag), ciphertext uploaded separately.
  return { ciphertext: Buffer.concat([authTag, encrypted]), iv: iv.toString("base64") };
}

export function decryptBuffer(packed: Buffer, ivBase64: string): Buffer {
  const iv = Buffer.from(ivBase64, "base64");
  const authTag = packed.subarray(0, 16);
  const encrypted = packed.subarray(16);
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}
