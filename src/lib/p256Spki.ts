// Pure helpers (no React Native imports, so they are unit-testable): the signing module hands back a P-256 public key as a raw X9.63 point (0x04|X|Y, 65 bytes); the server stores and checks
// base64 SubjectPublicKeyInfo. This wraps the point in the fixed P-256 SPKI header.
const SPKI_P256_PREFIX_HEX = "3059301306072a8648ce3d020106082a8648ce3d030107034200";   // SEQUENCE{ SEQUENCE{ id-ecPublicKey, prime256v1 }, BIT STRING(65 bytes) }

export const bytesToBase64 = (b: Uint8Array): string => { let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
export const base64ToBytes = (b64: string): Uint8Array => { const s = atob(b64); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };
const hexToBytes = (h: string): Uint8Array => { const out = new Uint8Array(h.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16); return out; };

/** Wrap a raw uncompressed P-256 point (65 bytes, base64) into base64 SubjectPublicKeyInfo. Throws if it isn't a 65-byte uncompressed point. */
export function pointToSpkiBase64(pointBase64: string): string {
  const point = base64ToBytes(pointBase64);
  if (point.length !== 65 || point[0] !== 0x04) throw new Error("Unexpected public key format");
  const prefix = hexToBytes(SPKI_P256_PREFIX_HEX);
  const out = new Uint8Array(prefix.length + point.length);
  out.set(prefix, 0); out.set(point, prefix.length);
  return bytesToBase64(out);
}
