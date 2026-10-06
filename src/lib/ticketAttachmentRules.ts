// Rules for a customer's support-ticket attachment. Pure (no React Native
// imports) so the same logic is unit-testable and shared by every screen that
// attaches a file. They mirror what the backend/storage already enforce:
//   - GET /support/upload-url and POST /support/tickets/:id/attachments accept
//     only PNG / JPG / PDF;
//   - the private `ticket-attachments` bucket rejects anything over 5,000,000
//     bytes (its configured file_size_limit — slightly under 5 MiB, so the app
//     must use this number or a file in the gap would pass here and then fail
//     at upload).
export const MAX_ATTACHMENT_BYTES = 5_000_000;
export const ALLOWED_ATTACHMENT_MIME_TYPES = ["image/png", "image/jpeg", "image/jpg", "application/pdf"];

// Returns a customer-facing reason the file can't be attached, or null if it's fine.
export function checkTicketAttachment(file: { mimeType?: string | null; size?: number | null }): string | null {
  if (!ALLOWED_ATTACHMENT_MIME_TYPES.includes(file.mimeType ?? "")) {
    return "Please choose a PNG, JPG, or PDF file.";
  }
  if ((file.size ?? 0) > MAX_ATTACHMENT_BYTES) {
    return "Attachments must be 5MB or smaller.";
  }
  return null;
}
