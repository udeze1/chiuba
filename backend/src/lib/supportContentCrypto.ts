import crypto from "crypto";

// Field-level encryption for support ticket text (support_tickets.description,
// ticket_messages.message) — free text customers write that can contain amounts,
// account details and personal information. Same AES-256-GCM scheme as
// statementEncryption.ts, but a separate key (SUPPORT_CONTENT_ENCRYPTION_KEY, 32
// bytes as 64 hex chars) so rotating or leaking one never affects the other.
//
// Stored form: "enc:v1:<iv base64>:<authTag+ciphertext base64>". Anything that
// does not start with that prefix is legacy plaintext and is returned unchanged
// by openSupportText(), so existing rows keep working with no backfill.
//
// Trade-off to know about: encrypted text can't be searched/filtered in SQL.
// Nothing currently does that (the routes only read it back by ticket id).

const PREFIX = "enc:v1:";
const ALGORITHM = "aes-256-gcm";

function getKey(): Buffer | null {
  const hex = process.env.SUPPORT_CONTENT_ENCRYPTION_KEY;
  if (!hex) return null;
  if (hex.length !== 64) throw new Error("SUPPORT_CONTENT_ENCRYPTION_KEY must be a 32-byte hex string (64 characters)");
  return Buffer.from(hex, "hex");
}

export function sealSupportText(plain: string): string {
  const key = getKey();
  if (!key) {
    // validateEnv() refuses to boot production without the key, so this only
    // ever happens in development. Never silently store plaintext in production.
    if (process.env.NODE_ENV === "production") {
      throw new Error("SUPPORT_CONTENT_ENCRYPTION_KEY is not set");
    }
    return plain;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const packed = Buffer.concat([cipher.getAuthTag(), encrypted]);
  return `${PREFIX}${iv.toString("base64")}:${packed.toString("base64")}`;
}

export function openSupportText<T extends string | null | undefined>(stored: T): T | string {
  if (typeof stored !== "string" || !stored.startsWith(PREFIX)) return stored;
  try {
    const key = getKey();
    if (!key) throw new Error("SUPPORT_CONTENT_ENCRYPTION_KEY is not set");
    const [ivB64, dataB64] = stored.slice(PREFIX.length).split(":");
    const packed = Buffer.from(dataB64, "base64");
    const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(packed.subarray(0, 16));
    return Buffer.concat([decipher.update(packed.subarray(16)), decipher.final()]).toString("utf8");
  } catch (err) {
    console.error("[SUPPORT_CRYPTO] could not decrypt a stored support text:", (err as Error).message);
    return "[This message could not be decrypted]";
  }
}
