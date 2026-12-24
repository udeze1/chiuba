import { describe, it, expect, vi } from "vitest";

// D-MF-08: pure behaviour of the evidence recorder (redaction, header allow-list, hashing, fail-open). The database behaviour (append-only, duplicates) is in
// provider-webhook-evidence.live.test.ts.

const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
let failInsert = false;
vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => ({
    select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }) }),
    insert: (row: Record<string, unknown>) => {
      if (failInsert) return { select: () => ({ single: async () => ({ data: null, error: { message: "boom" } }) }), then: (r: (v: unknown) => void) => r({ error: { message: "boom" } }) };
      inserts.push({ table, row });
      return { select: () => ({ single: async () => ({ data: { id: "evt-1" }, error: null }) }), then: (r: (v: unknown) => void) => r({ error: null }) };
    },
  });
  return { supabase: { from: (t: string) => chain(t) } };
});
const ingest = vi.fn(async () => undefined);
const audits: Array<{ input: any; opts: any }> = []; let auditFails = false;
vi.mock("../../src/lib/audit", () => ({ recordAudit: async (input: any, opts: any) => { if (auditFails) throw new Error("audit down"); audits.push({ input, opts }); return true; } }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: (...a: unknown[]) => ingest(...(a as [])) }));

import { redactPayload, sanitizeHeaders, bodySha256, recordWebhookEvidence, secureWebhookEvidence, REDACTED } from "../../src/lib/providerWebhookEvidence";

describe("redaction", () => {
  it("replaces the value of secret-looking keys at any depth and keeps everything else", () => {
    const out = redactPayload({ reference: "R1", amount: "500", signature: "abc", data: { token: "t", nested: [{ api_key: "k", ok: 1 }], note: "hello" }, Authorization: "Bearer x" }) as Record<string, any>;
    expect(out.reference).toBe("R1"); expect(out.amount).toBe("500"); expect(out.signature).toBe(REDACTED); expect(out.Authorization).toBe(REDACTED);
    expect(out.data.token).toBe(REDACTED); expect(out.data.nested[0].api_key).toBe(REDACTED); expect(out.data.nested[0].ok).toBe(1); expect(out.data.note).toBe("hello");
  });
  it("never leaks a secret value into the serialised evidence", () => {
    const text = JSON.stringify(redactPayload({ a: { password: "hunter2", pin: "1234", client_secret: "s3cr3t" } }));
    expect(text).not.toMatch(/hunter2|1234|s3cr3t/);
  });
  it("is safe on scalars, null and absurdly deep input", () => {
    expect(redactPayload(null)).toBeNull(); expect(redactPayload(5)).toBe(5);
    let deep: any = { v: 1 }; for (let i = 0; i < 40; i++) deep = { x: deep };
    expect(JSON.stringify(redactPayload(deep))).toContain("TRUNCATED");
  });
});

describe("headers", () => {
  it("keeps only the allow-list, never copies signature or authorisation headers, and reports that a signature was present", () => {
    const r = sanitizeHeaders({ "Content-Type": "application/json", "X-Signature": "deadbeef", Authorization: "Bearer zzz", "x-custom": "nope", "user-agent": "VFD" });
    expect(r.kept).toEqual({ "content-type": "application/json", "user-agent": "VFD" }); expect(r.signaturePresent).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/deadbeef|zzz/);
  });
});

describe("hash", () => {
  it("is the SHA-256 of the exact bytes", () => { expect(bodySha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"); });
});

describe("recording", () => {
  it("stores a redacted payload plus the hash of the ORIGINAL bytes for a verified delivery", async () => {
    inserts.length = 0; failInsert = false;
    const body = Buffer.from(JSON.stringify({ reference: "R9", amount: "100", signature: "sig-value" }));
    const r = await recordWebhookEvidence({ provider: "vfd", rawBody: body, headers: { "x-signature": "sig-value", "content-type": "application/json" }, signatureVerified: true, eventType: "inward_credit", providerReference: "R9" });
    expect(r.id).toBe("evt-1");
    const row = inserts[0].row as any;
    expect(row.body_sha256).toBe(bodySha256(body)); expect(row.raw_payload.signature).toBe(REDACTED); expect(row.raw_payload.reference).toBe("R9");
    expect(row.signature_present).toBe(true); expect(JSON.stringify(row)).not.toContain("sig-value");
  });
  it("stores NO payload for a delivery whose signature failed (hash and size only)", async () => {
    inserts.length = 0;
    await recordWebhookEvidence({ provider: "vfd", rawBody: Buffer.from("{\"x\":1}"), headers: {}, signatureVerified: false });
    const row = inserts[0].row as any; expect(row.raw_payload).toBeNull(); expect(row.raw_text).toBeNull(); expect(row.body_bytes).toBe(7); expect(row.signature_verified).toBe(false);
  });
  it("keeps a non-JSON body as truncated text rather than dropping it", async () => {
    inserts.length = 0;
    await recordWebhookEvidence({ provider: "vfd", rawBody: Buffer.from("not json at all"), headers: {}, signatureVerified: true });
    expect((inserts[0].row as any).raw_text).toBe("not json at all");
  });
  it("FAILS OPEN and says so: a write error returns no id, raises an alert, and does not throw", async () => {
    failInsert = true; ingest.mockClear();
    const r = await recordWebhookEvidence({ provider: "vfd", rawBody: Buffer.from("{}"), headers: {}, signatureVerified: true });
    expect(r.id).toBeNull(); expect(ingest).toHaveBeenCalledTimes(1); failInsert = false;
  });
});

describe("secureWebhookEvidence: a verified callback is never processed without durable evidence", () => {
  const input = () => ({ provider: "vfd", rawBody: Buffer.from(JSON.stringify({ reference: "R1", amount: "100", signature: "sig-value" })), headers: {}, signatureVerified: true, eventType: "inward_credit", providerReference: "R1" });
  it("primary table works: mode primary, no fallback used", async () => {
    inserts.length = 0; audits.length = 0; failInsert = false; auditFails = false;
    const r = await secureWebhookEvidence(input()); expect(r.mode).toBe("primary"); expect(r.id).toBe("evt-1"); expect(audits).toHaveLength(0);
  });
  it("primary fails: a REQUIRED audit record carries the evidence (hash, size, reference, redacted payload, no secret) and processing may proceed", async () => {
    inserts.length = 0; audits.length = 0; failInsert = true; auditFails = false;
    const r = await secureWebhookEvidence(input()); expect(r.mode).toBe("fallback"); expect(audits).toHaveLength(1);
    expect(audits[0].opts).toEqual({ required: true }); const m = audits[0].input.metadata;
    expect(m.bodySha256).toBe(bodySha256(input().rawBody)); expect(m.providerReference).toBe("R1"); expect(m.redactedPayload.signature).toBe(REDACTED); expect(JSON.stringify(audits[0].input)).not.toContain("sig-value");
    failInsert = false;
  });
  it("BOTH fail: mode none (the route must refuse and not process), and a critical event is raised", async () => {
    inserts.length = 0; audits.length = 0; failInsert = true; auditFails = true; ingest.mockClear();
    const r = await secureWebhookEvidence(input()); expect(r.mode).toBe("none");
    expect(ingest.mock.calls.some((c: any) => c[0]?.event_type === "webhook_refused_no_evidence" && c[0]?.severity === "critical")).toBe(true);
    failInsert = false; auditFails = false;
  });
});
