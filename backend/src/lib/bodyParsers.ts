import express from "express";

// ── Request-body limits ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Every route keeps the global 1 MB JSON cap (blast-radius control). The ONE exception is the liveness selfie upload, which legitimately carries a photo:
//   * the app shrinks the photo to about 1024 px / well under 1.5 MB before sending (src/lib/imagePrep.ts), which is about 2 MB as base64 text;
//   * the route therefore allows 3 MB, a margin above that and far below anything abusive;
//   * the larger parser runs INSIDE the route, AFTER authentication and the per-user liveness rate limit, so an unauthenticated caller can never make the server buffer
//     more than the global 1 MB (the path is skipped by the global parser and gets no parser until the caller is authenticated);
//   * only application/json is ever parsed (express.json ignores other content types), and the global stack has no multipart/urlencoded/raw parser, so there is no
//     alternate request format that carries a larger body.
// A request over the limit is answered 413 with a plain-language message by the global error handler (middleware/errorHandler.ts).
export const DEFAULT_JSON_LIMIT = "1mb";
export const LIVENESS_JSON_LIMIT = "3mb";
export const LIVENESS_PATH = "/auth/verify-liveness";

/** Same normalisation Express routing applies to this path (case-insensitive, trailing slash tolerated), so a variant spelling cannot dodge either side. */
export const isLivenessUpload = (req: { method: string; path: string }): boolean =>
  req.method === "POST" && req.path.toLowerCase().replace(/\/+$/, "") === LIVENESS_PATH;

/** The parser used inside the liveness route (after auth and rate limiting). */
export const livenessJsonParser = express.json({ limit: LIVENESS_JSON_LIMIT });

/**
 * Installs the global JSON parser: 1 MB everywhere, keeping the raw bytes for webhook signature checks, and skipping the liveness upload path (which parses its own,
 * larger body only after the caller is authenticated).
 */
export function installGlobalJsonParser(app: express.Express): void {
  const json = express.json({
    limit: DEFAULT_JSON_LIMIT,
    verify: (req: express.Request & { rawBody?: Buffer }, _res, buf) => { req.rawBody = Buffer.from(buf); },
  });
  app.use((req, res, next) => (isLivenessUpload(req) ? next() : json(req, res, next)));
}
