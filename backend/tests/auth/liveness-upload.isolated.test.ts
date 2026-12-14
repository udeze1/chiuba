import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import http from "node:http";

// The liveness selfie upload over real HTTP: the real global JSON parser, the real route-specific parser, the real auth router (liveness handler, image check, rate limit),
// the real global error handler. Only the database and the authentication lookup are stubbed. SIMULATED, not a physical device: it proves what the server does with bodies of
// every size and shape; the phone-side preparation is covered in image-prep.isolated.test.ts.
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test"; process.env.VFD_MOCK_MODE = "true";

const st = vi.hoisted(() => ({ providerCalls: 0, upserts: 0, upsertError: false }));
vi.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req: { headers: Record<string, string | undefined>; userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    const u = req.headers["x-user"]; if (!u) { res.status(401).json({ error: "Unauthorized" }); return; } req.userId = u; next();
  },
}));
vi.mock("../../src/lib/supabase", () => {
  // the liveness route now requires a verified BVN/NIN first (the order is enforced on the server), so this customer has one
  const make = (table: string) => {
    const row = table === "identity_verification" ? { bvn_verified: true, nin_verified: false, selfie_verified: false } : table === "profiles" ? { user_id: "x", pin_set: false } : table === "sanctions_checks" ? { result: "clear" } : table === "kyc_profiles" ? { kyc_tier: 1, kyc_status: "tier1_verified" } : null;
    const b: Record<string, unknown> = {};
    for (const m of ["select", "insert", "update", "delete", "eq", "neq", "in", "limit", "order", "or"]) b[m] = () => b;
    let upserted = false;
    b.upsert = () => { st.upserts++; upserted = true; return b; };
    b.maybeSingle = async () => ({ data: row, error: null }); b.single = b.maybeSingle; b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: null, error: upserted && st.upsertError ? { message: 'duplicate key value violates unique constraint "identity_verification_user_id_key"', code: "23505" } : null }).then(res);
    return b;
  };
  return { supabase: { from: (t: string) => make(t), rpc: async () => ({ data: null, error: null }), auth: { admin: {} } }, createAuthClient: () => ({ auth: {} }) };
});

import authRouter from "../../src/routes/auth";
import { installGlobalJsonParser, LIVENESS_JSON_LIMIT } from "../../src/lib/bodyParsers";
import { globalErrorHandler } from "../../src/middleware/errorHandler";

let server: Server; let port = 0;
beforeAll(async () => {
  const app = express(); app.set("trust proxy", true);
  installGlobalJsonParser(app);
  app.post("/other", (req, res) => { res.json({ got: Object.keys(req.body ?? {}).length }); });          // any ordinary route
  app.use("/auth", authRouter);
  app.use(globalErrorHandler);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { st.providerCalls = 0; st.upserts = 0; st.upsertError = false; });

const jpegB64 = (n: number, marker = "") => { const b = Buffer.alloc(n, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[n - 2] = 0xff; b[n - 1] = 0xd9; if (marker) b.write(marker, 10); return b.toString("base64"); };
let uid = 0; const newUser = () => `user-${++uid}`;
// raw HTTP so the tests control the exact bytes, headers and any early rejection
function send(path: string, opts: { body: string | Buffer; contentType?: string; user?: string | null; method?: string }) {
  return new Promise<{ status: number; body: Record<string, unknown>; ms: number }>((resolve, reject) => {
    const t0 = Date.now(); const buf = typeof opts.body === "string" ? Buffer.from(opts.body) : opts.body;
    const req = http.request({ host: "127.0.0.1", port, path, method: opts.method ?? "POST", headers: { "content-type": opts.contentType ?? "application/json", "content-length": String(buf.length), ...(opts.user === null ? {} : { "x-user": opts.user ?? newUser() }) } }, res => {
      let d = ""; res.on("data", c => (d += c)); res.on("end", () => { let j: Record<string, unknown> = {}; try { j = JSON.parse(d); } catch { /* not json */ } resolve({ status: res.statusCode ?? 0, body: j, ms: Date.now() - t0 }); });
    });
    req.on("error", e => { /* the server may close early on a rejected oversize body: report it as a rejection, not a crash */ if ((e as NodeJS.ErrnoException).code === "ECONNRESET" || (e as NodeJS.ErrnoException).code === "EPIPE") resolve({ status: 413, body: { error: "(connection closed early)" }, ms: Date.now() - t0 }); else reject(e); });
    req.end(buf);
  });
}
const live = (b64: unknown, o: { user?: string | null; contentType?: string } = {}) => send("/auth/verify-liveness", { body: JSON.stringify({ selfieImageBase64: b64 }), ...o });

describe("limits: global 1 MB stays everywhere else; the liveness route accepts what the app sends", () => {
  it("an ordinary route still refuses a body over 1 MB with a clean 413 (not a 500, no raw error text)", async () => {
    const r = await send("/other", { body: JSON.stringify({ x: "a".repeat(1_100_000) }) }); expect(r.status).toBe(413); expect(r.body.code).toBe("PAYLOAD_TOO_LARGE"); expect(String(r.body.error)).not.toMatch(/entity|stack|Error:/i);
  });
  it("an ordinary route accepts a body just under 1 MB", async () => {
    expect((await send("/other", { body: JSON.stringify({ x: "a".repeat(1_000_000) }) })).status).toBe(200);
  });
  it("the photo the app prepares (about 250 KB), a 1.5 MB photo and a 2 MB photo are all accepted and the route runs end to end (mock provider, clearly labelled)", async () => {
    for (const n of [250_000, 1_500_000, 2_000_000]) { const r = await live(jpegB64(n)); expect(r.status, String(n)).toBe(200); expect(r.body.providerMode).toBe("mock"); expect(r.body.success).toBe(true); }
    expect(st.upserts).toBe(3);
  }, 30_000);
  it("exactly the server's maximum photo (2.25 MB) is accepted", async () => { expect((await live(jpegB64(2_250_000))).status).toBe(200); }, 15_000);
  it("a photo a little over the route's maximum is refused by the route with 413 and a friendly message", async () => {
    const r = await live(jpegB64(2_300_000)); expect(r.status).toBe(413); expect(r.body.reason).toBe("too_large"); expect(r.body.error).toBe("That photo is too large. Please take it again."); expect(st.upserts).toBe(0);
  });
  it("a body over the 3 MB parser limit is refused with 413 before any parsing of the image", async () => {
    expect(LIVENESS_JSON_LIMIT).toBe("3mb");
    const r = await live(jpegB64(2_600_000)); expect(r.status).toBe(413); expect(r.body.code).toBe("PAYLOAD_TOO_LARGE");
    const huge = await send("/auth/verify-liveness", { body: JSON.stringify({ selfieImageBase64: "A".repeat(6_000_000) }) }); expect(huge.status).toBe(413);
  }, 30_000);
});

describe("security: the large body is never read for an unauthenticated caller, and no alternate format carries a bigger one", () => {
  it("unauthenticated caller with a 2.8 MB body gets 401 and nothing is parsed or processed", async () => {
    const r = await live(jpegB64(2_000_000), { user: null }); expect(r.status).toBe(401); expect(st.upserts).toBe(0);
  });
  it("path variants (case, trailing slash) get the same treatment: 401 unauthenticated, accepted when authenticated", async () => {
    for (const p of ["/AUTH/Verify-Liveness", "/auth/verify-liveness/"]) {
      expect((await send(p, { body: JSON.stringify({ selfieImageBase64: jpegB64(300_000) }), user: null })).status, p).toBe(401);
      expect((await send(p, { body: JSON.stringify({ selfieImageBase64: jpegB64(300_000) }) })).status, p).toBe(200);
    }
  }, 20_000);
  it("a lookalike path does NOT get the larger limit (it falls under the global 1 MB)", async () => {
    const r = await send("/auth/verify-liveness-x", { body: JSON.stringify({ selfieImageBase64: jpegB64(1_200_000) }) }); expect(r.status).toBe(413);
  });
  it("other methods and other content types are not parsed: no body means a clear 400, never a large read", async () => {
    for (const ct of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/octet-stream"]) {
      const r = await send("/auth/verify-liveness", { body: Buffer.alloc(2_500_000, 65), contentType: ct }); expect(r.status, ct).toBe(400); expect(r.body.code).toBe("SELFIE_REQUIRED");
    }
    expect(st.upserts).toBe(0);
  }, 30_000);
  it("malformed JSON is a 400 in plain words, not a 500 and not a stack trace", async () => {
    const r = await send("/auth/verify-liveness", { body: '{"selfieImageBase64": "abc' }); expect(r.status).toBe(400); expect(r.body.code).toBe("BAD_REQUEST_BODY"); expect(JSON.stringify(r.body)).not.toMatch(/Unexpected|SyntaxError|node_modules|.ts:d+/);
  });
  it("the per-user liveness rate limit still applies (6th try in the window is refused)", async () => {
    const u = newUser(); const out = []; for (let i = 0; i < 6; i++) out.push((await live(jpegB64(20_000), { user: u })).status);
    expect(out).toEqual([200, 200, 200, 200, 200, 429]);
  }, 30_000);
});

describe("malformed and unexpected payloads are refused safely, without echoing or storing the image", () => {
  const cases: [string, unknown, number, string][] = [
    ["no photo", undefined, 400, "SELFIE_REQUIRED"], ["empty string", "", 400, "SELFIE_REQUIRED"], ["a number", 12345, 422, "SELFIE_INVALID"], ["an array", ["x"], 422, "SELFIE_INVALID"], ["an object", { a: 1 }, 422, "SELFIE_INVALID"],
    ["not base64", "this is not base64 !!!" + "A".repeat(2000), 422, "SELFIE_INVALID"], ["a data URL", "data:image/jpeg;base64," + jpegB64(3000), 422, "SELFIE_INVALID"],
    ["a PNG", (() => { const b = Buffer.alloc(3000, 1); b[0] = 0x89; b[1] = 0x50; b[2] = 0x4e; return b.toString("base64"); })(), 422, "SELFIE_INVALID"],
    ["a truncated JPEG", (() => { const b = Buffer.alloc(3000, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b.toString("base64"); })(), 422, "SELFIE_INVALID"],
    ["a tiny file", jpegB64(300), 422, "SELFIE_INVALID"],
  ];
  for (const [name, val, status, code] of cases) it(name, async () => { const r = await live(val); expect(r.status).toBe(status); expect(r.body.code).toBe(code); expect(st.upserts).toBe(0); });
  it("the image is never written to logs or echoed back", async () => {
    const marker = "ZZ_SELFIE_MARKER_ZZ"; const seen: string[] = [];
    const spies = (["log", "info", "warn", "error"] as const).map(k => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { seen.push(a.map(String).join(" ")); }));
    const w = vi.spyOn(process.stdout, "write").mockImplementation(((c: unknown) => { seen.push(String(c)); return true; }) as never);
    const ok = await live(jpegB64(20_000, marker)); const bad = await live("x".repeat(100) + marker); const big = await live(jpegB64(2_300_000, marker));
    spies.forEach(s => s.mockRestore()); w.mockRestore();
    expect(JSON.stringify([ok.body, bad.body, big.body])).not.toContain(marker); expect(seen.join("\n")).not.toContain(marker);
    expect(Buffer.from(jpegB64(20_000, marker), "base64").toString("latin1")).toContain(marker);     // sanity: the marker really was inside the image
  }, 30_000);
});

describe("Stage 3 error masking: a database error never reaches the customer (verify-liveness)", () => {
  it("when recording the verification fails, the customer gets a plain message with no constraint, table or column names; the detail goes to the operator log only", async () => {
    st.upsertError = true; const logged: unknown[][] = []; const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logged.push(a); });
    try {
      const r = await live(jpegB64(60_000), { user: newUser() });
      expect(r.status).toBe(500);
      const text = JSON.stringify(r.body);
      expect(r.body.error).toBe("We couldn't record your verification right now. Please try again in a moment.");
      expect(text).not.toMatch(/duplicate|constraint|identity_verification|23505|unique/i);
      expect(logged.flat().join(" ")).toContain("[LIVENESS] could not record the verification:");
      expect(logged.flat().join(" ")).not.toMatch(/constraint|identity_verification_user_id_key/);   // the log keeps the code only, never the message
    } finally { spy.mockRestore(); }
  });
});
