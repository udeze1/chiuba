/**
 * CHiUBA — isolated VFD webhook receiver, for live sandbox testing.
 *
 * Deliberately NOT part of backend/src/routes/webhooks.ts or
 * VFDPaymentProvider.ts, and does not import either. Nothing here touches
 * CHiUBA's real ledger, Supabase, or the real provider abstraction — this is
 * a standalone throwaway HTTP server whose only job is to receive and record
 * whatever VFD's DEV sandbox actually sends to a webhook URL, so we can
 * verify real behaviour before writing any production integration code.
 *
 * What this tests, per the explicit task:
 *   1. Incoming-credit notifications — real shape, real headers.
 *   2. Signature verification — VFD's docs only say "Authentication or IP
 *      whitelisting are advised" (no HMAC/signature scheme documented). This
 *      receiver logs every header so we can confirm, against a REAL
 *      delivery, whether any signature-like header is actually sent.
 *   3. Duplicate webhook handling — in-memory dedupe keyed on the payload's
 *      own transaction/session identifier; a second delivery of the same
 *      event is logged as a duplicate, not reprocessed.
 *   4. Failed processing / retry behaviour — the FIRST delivery for any
 *      given key is deliberately failed (HTTP 500) so we can observe,
 *      against the real sandbox, whether VFD retries at all and on what
 *      schedule. Every delivery after the first for that key succeeds (200).
 *
 * This script does NOT register itself with VFD — exposing it publicly
 * (e.g. via `cloudflared tunnel --url http://localhost:4790`) and pasting
 * that URL into VFD's dashboard "Configure webhooks" screen is a manual,
 * one-time step that has to happen on the user's side, same pattern as
 * product subscription earlier in this integration.
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_webhook_receiver.ts
 */

import express from "express";
import fs from "fs";
import path from "path";

const PORT = 4790;
const LOG_FILE = path.join(__dirname, "../../.tmp_vfd_webhook_log.jsonl");

const app = express();
// Capture EVERY request body as a raw Buffer regardless of Content-Type,
// then attempt JSON.parse ourselves. Confirmed necessary: a real VFD
// delivery arrived with a malformed, duplicated Content-Type
// ("application/json, application/json"), which express.json()'s
// content-type matching silently refused to parse -- the real payload was
// lost entirely on the first real delivery. Never trust the parser
// selection for an observation tool whose whole job is capturing exactly
// what arrives.
app.use((req, _res, next) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    (req as any).rawBody = Buffer.concat(chunks).toString("utf8");
    next();
  });
});

type SeenRecord = { firstSeenAt: string; deliveryCount: number };
const seen = new Map<string, SeenRecord>();

function deriveEventKey(body: any): string {
  if (body && typeof body === "object") {
    return (
      body.sessionId ?? body.transactionId ?? body.txnId ?? body.reference ??
      JSON.stringify(body)
    );
  }
  return String(body);
}

function logLine(entry: Record<string, unknown>) {
  const line = JSON.stringify({ receivedAt: new Date().toISOString(), ...entry });
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + "\n");
}

// Common request-ID header names across providers/proxies -- surfaced as its
// own field so it's visible at a glance, in addition to the full headers dump.
const REQUEST_ID_HEADER_CANDIDATES = [
  "x-request-id", "x-correlation-id", "request-id", "x-vfd-request-id",
  "x-amzn-trace-id", "cf-ray", "x-trace-id",
];

function extractRequestId(headers: Record<string, unknown>): string | null {
  for (const name of REQUEST_ID_HEADER_CANDIDATES) {
    const v = headers[name];
    if (typeof v === "string") return v;
  }
  return null;
}

app.all("/vfd-webhook-test", (req, res) => {
  const rawBody: string = (req as any).rawBody ?? "";
  let parsedBody: unknown = rawBody;
  if (rawBody.length > 0) {
    try { parsedBody = JSON.parse(rawBody); } catch { parsedBody = rawBody; }
  }

  const headers = { ...req.headers };
  const signatureLikeHeaders = Object.keys(headers).filter(h =>
    /signature|hmac|checksum|x-webhook|x-vfd|auth/i.test(h)
  );
  const requestId = extractRequestId(headers as Record<string, unknown>);

  const eventKey = deriveEventKey(parsedBody);
  const existing = seen.get(eventKey);

  if (!existing) {
    seen.set(eventKey, { firstSeenAt: new Date().toISOString(), deliveryCount: 1 });
    logLine({
      kind: "FIRST_DELIVERY_DELIBERATELY_FAILED",
      method: req.method,
      url: req.originalUrl,
      requestId,
      headers,
      signatureLikeHeadersFound: signatureLikeHeaders,
      rawBody,
      parsedBody,
      eventKey,
    });
    // Deliberate failure on first delivery of each distinct event, to observe
    // VFD's real retry behaviour against the live sandbox.
    res.status(500).json({ error: "simulated processing failure (first delivery, intentional)" });
    return;
  }

  existing.deliveryCount += 1;
  const isDuplicate = existing.deliveryCount > 1;
  logLine({
    kind: isDuplicate ? "SUBSEQUENT_DELIVERY_SUCCESS" : "DELIVERY",
    deliveryCount: existing.deliveryCount,
    secondsSinceFirstSeen: (Date.now() - new Date(existing.firstSeenAt).getTime()) / 1000,
    method: req.method,
    url: req.originalUrl,
    requestId,
    headers,
    signatureLikeHeadersFound: signatureLikeHeaders,
    rawBody,
    parsedBody,
    eventKey,
  });
  res.status(200).json({ status: "received" });
});

app.get("/vfd-webhook-test/_log", (_req, res) => {
  const content = fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, "utf8") : "";
  res.type("text/plain").send(content);
});

app.listen(PORT, () => {
  console.log(`VFD webhook test receiver listening on http://localhost:${PORT}/vfd-webhook-test`);
  console.log(`Log file: ${LOG_FILE}`);
  console.log(`Log endpoint: http://localhost:${PORT}/vfd-webhook-test/_log`);
  console.log("\nThis is a standalone test server -- not part of webhooks.ts or VFDPaymentProvider.ts.");
  console.log("Expose it publicly (e.g. cloudflared) and register that URL in VFD's dashboard to receive real deliveries.\n");
});
