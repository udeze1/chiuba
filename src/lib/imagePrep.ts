// ── Automatic photo preparation ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Phones differ: an iPhone front camera can produce 12 MP / 3-5 MB files, an Android handset anything from 2 MP to 50 MP, in JPEG, HEIC or PNG. The customer must never see
// that. Before any photo leaves the phone it is: decoded with its orientation applied, scaled DOWN (never up) so its longer side is at most MAX_DIMENSION, re-encoded as
// JPEG, and checked against a byte budget. If the first attempt is over budget it is tried again smaller (a short, fixed ladder), and only if every step fails does the
// customer get a plain message to retake the photo. The base64 text is produced once, from the small image, never from the full-resolution original.
//
// This file is pure (no native module) so it is tested with fake cameras of many sizes (tests/auth/image-prep.isolated.test.ts). The real engine is in imagePrepExpo.ts.

export const SELFIE_MAX_DIMENSION = 1024;
export const SELFIE_MIN_SHORT_SIDE = 200;                    // below this a face is not recognisable
export const SELFIE_MAX_BYTES = 1_500_000;                   // decoded JPEG; the server accepts up to 2.25 MB and 3 MB of JSON
export const SELFIE_LADDER: readonly { maxDimension: number; compress: number }[] = [
  { maxDimension: 1024, compress: 0.8 }, { maxDimension: 1024, compress: 0.65 }, { maxDimension: 800, compress: 0.6 }, { maxDimension: 640, compress: 0.5 },
];

export type PreparedImage = { uri: string; width: number; height: number; base64: string; bytes: number; attempts: number };
export type ImagePrepFailure = "unreadable" | "too_small" | "too_large_after_compression";
export class ImagePrepError extends Error {
  constructor(readonly reason: ImagePrepFailure, message: string) { super(message); this.name = "ImagePrepError"; }
}

/** Decoded size of a base64 string without decoding it. */
export function base64Bytes(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

/** New size so the longer side is at most `max`, keeping the aspect ratio. Never enlarges. Returns null when no resize is needed. */
export function scaleDownTo(width: number, height: number, max: number): { width: number; height: number } | null {
  const longer = Math.max(width, height);
  if (longer <= max) return null;
  const f = max / longer;
  return { width: Math.max(1, Math.round(width * f)), height: Math.max(1, Math.round(height * f)) };
}

// A narrow seam so the logic can be exercised without a phone.
export interface DecodedImage { readonly width: number; readonly height: number }
export interface ImageEngine<T extends DecodedImage = DecodedImage> {
  /** Decode the file with its EXIF orientation applied. Throws if the file is not a readable image. */
  load(uri: string): Promise<T>;
  /** A resized copy (the original is left alone). */
  resize(img: T, size: { width: number; height: number }): Promise<T>;
  /** Encode as JPEG at `compress` (0-1) and return the file plus its base64 text. */
  saveJpeg(img: T, compress: number): Promise<{ uri: string; width: number; height: number; base64: string }>;
}

export async function prepareImage<T extends DecodedImage>(uri: string, engine: ImageEngine<T>, opts: { ladder?: typeof SELFIE_LADDER; maxBytes?: number; minShortSide?: number } = {}): Promise<PreparedImage> {
  const ladder = opts.ladder ?? SELFIE_LADDER, maxBytes = opts.maxBytes ?? SELFIE_MAX_BYTES, minShort = opts.minShortSide ?? SELFIE_MIN_SHORT_SIDE;
  let original: T;
  try { original = await engine.load(uri); } catch { throw new ImagePrepError("unreadable", "We couldn't read that photo. Please take it again."); }
  if (!(original.width > 0 && original.height > 0)) throw new ImagePrepError("unreadable", "We couldn't read that photo. Please take it again.");
  if (Math.min(original.width, original.height) < minShort) throw new ImagePrepError("too_small", "That photo is too small. Please take it again, a little closer to the camera.");

  let attempts = 0;
  for (const step of ladder) {
    attempts++;
    try {
      const target = scaleDownTo(original.width, original.height, step.maxDimension);
      const img = target ? await engine.resize(original, target) : original;
      const out = await engine.saveJpeg(img, step.compress);
      const bytes = base64Bytes(out.base64);
      if (bytes > 0 && bytes <= maxBytes) return { uri: out.uri, width: out.width, height: out.height, base64: out.base64, bytes, attempts };
    } catch { /* try the next, smaller step */ }
  }
  throw new ImagePrepError("too_large_after_compression", "We couldn't prepare that photo. Please take it again.");
}
