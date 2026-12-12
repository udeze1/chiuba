// Stage 3 (Batch 4, founder Decision 6): sensitive documents are released ONLY by the backend. The browser never receives a storage path, a storage URL or a signed URL.
// Order of every release: permission -> written reason -> audit INTENT persisted (fail closed) -> read the stored bytes -> send them with no-store headers -> completion record.
// This module holds the shared, side-effect-light pieces; the routes own the permission and audit steps so each route's audit action stays explicit.
import type { Response } from "express";
import { supabase } from "./supabase";

export const MIN_REASON_LENGTH = 10;
export const MAX_REASON_LENGTH = 500;
/** Content types a release may carry; anything else is sent as an opaque download so the browser never renders it as active content. */
const RENDERABLE = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"]);
const MAX_RELEASE_BYTES = 15 * 1024 * 1024;

/** The reason an administrator gives for opening a document. Returns the trimmed reason, or null if it is missing, too short, too long or contains control characters. */
export function parseAccessReason(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  // eslint-disable-next-line no-control-regex
  if (s.length < MIN_REASON_LENGTH || s.length > MAX_REASON_LENGTH || /[\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
}

export type StoredFile = { ok: true; bytes: Buffer; contentType: string } | { ok: false; reason: "missing" | "too_large" | "error" };

/** Reads one private object. Never logs the path or the content. */
export async function readPrivateFile(bucket: "identity-documents" | "ticket-attachments", path: string): Promise<StoredFile> {
  try {
    const { data, error } = await supabase.storage.from(bucket).download(path);
    if (error || !data) return { ok: false, reason: /not.?found|does not exist|404/i.test(error?.message ?? "") ? "missing" : "error" };
    const bytes = Buffer.from(await data.arrayBuffer());
    if (bytes.length > MAX_RELEASE_BYTES) return { ok: false, reason: "too_large" };
    const ct = (data.type || "").split(";")[0].trim().toLowerCase();
    return { ok: true, bytes, contentType: RENDERABLE.has(ct) ? ct : "application/octet-stream" };
  } catch { return { ok: false, reason: "error" }; }
}

/** Sends released bytes with headers that stop caching, sniffing and active-content rendering. */
export function sendReleasedFile(res: Response, file: { bytes: Buffer; contentType: string }): void {
  res.status(200);
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Length", String(file.bytes.length));
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  res.setHeader("Content-Disposition", file.contentType === "application/octet-stream" ? 'attachment; filename="document"' : 'inline; filename="document"');
  res.end(file.bytes);
}

/** A customer-safe view of a stored ID number: only the last four characters. */
export function maskDocumentNumber(n: string | null | undefined): string | null {
  if (!n) return null;
  const s = String(n); return s.length <= 4 ? "****" : `${"*".repeat(Math.min(s.length - 4, 12))}${s.slice(-4)}`;
}
