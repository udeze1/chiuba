import { describe, it, expect } from "vitest";
import { prepareImage, scaleDownTo, base64Bytes, ImagePrepError, SELFIE_MAX_BYTES, SELFIE_MAX_DIMENSION, SELFIE_LADDER, type ImageEngine, type DecodedImage } from "../../../src/lib/imagePrep";
import { describeSelfieFailure } from "../../../src/lib/uploadMessages";
import { checkSelfieBase64, SELFIE_MAX_BYTES as SERVER_MAX } from "../../src/lib/selfieImage";

// SIMULATED CAMERAS. These run the app's REAL preparation logic (src/lib/imagePrep.ts) against a fake image engine that behaves like a phone's decoder/encoder: it reports a
// size, scales it, and produces JPEG text whose length follows a simple model (pixels x bits-per-pixel from the compression setting). They prove the sizing/retry/validation
// logic for many camera shapes; they are NOT tests on a physical iPhone or Android handset (see docs/launch/ONBOARDING_STAGE_LEDGER.md for what was actually run on a device).
type Img = DecodedImage & { id: number };
function fakePhone(opts: { width: number; height: number; noise?: number; failLoad?: boolean; failSaveFirst?: number }) {
  const log: { op: string; w?: number; h?: number; compress?: number }[] = []; let saves = 0;
  const engine: ImageEngine<Img> = {
    async load() { log.push({ op: "load" }); if (opts.failLoad) throw new Error("not an image"); return { id: 0, width: opts.width, height: opts.height }; },
    async resize(img, size) { log.push({ op: "resize", w: size.width, h: size.height }); return { id: img.id + 1, width: size.width, height: size.height }; },
    async saveJpeg(img, compress) {
      saves++; log.push({ op: "save", w: img.width, h: img.height, compress });
      if (saves <= (opts.failSaveFirst ?? 0)) throw new Error("encoder busy");
      const bytes = Math.round(img.width * img.height * (0.05 + compress * 0.4) * (opts.noise ?? 1));
      return { uri: `file:///cache/prepared-${saves}.jpg`, width: img.width, height: img.height, base64: "A".repeat(Math.ceil(bytes / 3) * 4) };
    },
  };
  return { engine, log };
}

const CAMERAS: [string, number, number][] = [
  ["iPhone 15 Pro front camera, portrait 12 MP", 3024, 4032], ["iPhone landscape", 4032, 3024], ["Android flagship 50 MP", 8160, 6120], ["Android 108 MP portrait", 9000, 12000],
  ["Android budget 8 MP", 2448, 3264], ["square 12 MP", 3464, 3464], ["ultra-wide 4000x1500", 4000, 1500], ["tall panorama-like 1500x4000", 1500, 4000],
  ["already small 800x600", 800, 600], ["exactly the limit 1024x768", 1024, 768], ["one pixel over 1025x769", 1025, 769], ["VGA 640x480", 640, 480], ["minimum usable 200x300", 200, 300],
];

describe("sizing", () => {
  it("scales down so the longer side is at most the maximum, keeping the aspect ratio, and never enlarges", () => {
    expect(scaleDownTo(3024, 4032, 1024)).toEqual({ width: 768, height: 1024 });
    expect(scaleDownTo(4032, 3024, 1024)).toEqual({ width: 1024, height: 768 });
    expect(scaleDownTo(8160, 6120, 1024)).toEqual({ width: 1024, height: 768 });
    expect(scaleDownTo(1024, 768, 1024)).toBeNull(); expect(scaleDownTo(800, 600, 1024)).toBeNull(); expect(scaleDownTo(1, 1, 1024)).toBeNull();
    for (const [, w, h] of CAMERAS) { const t = scaleDownTo(w, h, 1024); if (t) { expect(Math.max(t.width, t.height)).toBe(1024); expect(Math.abs(t.width / t.height - w / h)).toBeLessThan(0.01); expect(t.width).toBeGreaterThan(0); } }
  });
  it("base64 byte maths is exact", () => { expect(base64Bytes("")).toBe(0); expect(base64Bytes("QQ==")).toBe(1); expect(base64Bytes("QUI=")).toBe(2); expect(base64Bytes("QUJD")).toBe(3); expect(base64Bytes("A".repeat(400))).toBe(300); });
});

describe("every camera shape is prepared automatically and lands under the budget", () => {
  for (const [name, w, h] of CAMERAS) {
    it(name, async () => {
      const phone = fakePhone({ width: w, height: h });
      const r = await prepareImage("file:///camera/IMG.heic", phone.engine);
      expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(SELFIE_MAX_DIMENSION);
      expect(r.bytes).toBeLessThanOrEqual(SELFIE_MAX_BYTES);
      expect(r.bytes).toBeLessThanOrEqual(SERVER_MAX);                                   // and therefore under what the server accepts
      expect(base64Bytes(r.base64)).toBe(r.bytes);
      expect(Math.abs(r.width / r.height - w / h)).toBeLessThan(0.01);                   // orientation/aspect preserved: portrait stays portrait, landscape stays landscape
      expect((r.height > r.width)).toBe(h > w);
      if (Math.max(w, h) <= SELFIE_MAX_DIMENSION) expect(phone.log.some(o => o.op === "resize")).toBe(false);     // small images are not touched or enlarged
      expect(r.attempts).toBe(1);
    });
  }
  it("the typical iPhone selfie becomes a few hundred KB, far below the 1 MB global cap that originally rejected it", async () => {
    const r = await prepareImage("file:///x.jpg", fakePhone({ width: 3024, height: 4032 }).engine);
    expect(r.bytes).toBeLessThan(500_000);
    const original = Math.round(3024 * 4032 * (0.05 + 0.7 * 0.4) / 1); expect(original).toBeGreaterThan(1_000_000);   // the unprepared photo really was over the old cap
  });
});

describe("hard cases", () => {
  it("a very detailed (noisy) photo that is too big at the first setting is retried smaller, automatically", async () => {
    const phone = fakePhone({ width: 4032, height: 3024, noise: 8 });
    const r = await prepareImage("file:///x.jpg", phone.engine);
    expect(r.attempts).toBeGreaterThan(1); expect(r.bytes).toBeLessThanOrEqual(SELFIE_MAX_BYTES);
    const saves = phone.log.filter(o => o.op === "save"); expect(saves[1].compress! <= saves[0].compress! || saves[1].w! < saves[0].w!).toBe(true);
  });
  it("a temporary encoder failure on the first attempt is retried, not surfaced", async () => {
    const r = await prepareImage("file:///x.jpg", fakePhone({ width: 3000, height: 4000, failSaveFirst: 1 }).engine); expect(r.attempts).toBe(2);
  });
  it("a photo that cannot be made small enough fails with a plain message and returns nothing oversize", async () => {
    await expect(prepareImage("file:///x.jpg", fakePhone({ width: 4000, height: 3000, noise: 60 }).engine)).rejects.toMatchObject({ reason: "too_large_after_compression" });
    expect(SELFIE_LADDER.length).toBeGreaterThanOrEqual(3);
  });
  it("a corrupted or unsupported file is reported as unreadable, with a message the customer can act on", async () => {
    const err = await prepareImage("file:///bad.bin", fakePhone({ width: 1, height: 1, failLoad: true }).engine).catch(e => e);
    expect(err).toBeInstanceOf(ImagePrepError); expect(err.reason).toBe("unreadable"); expect(err.message).toMatch(/take it again/);
    expect(err.message).not.toMatch(/Error|exception|undefined|null|stack/i);
  });
  it("a zero-sized image is unreadable; a tiny one is rejected as too small", async () => {
    await expect(prepareImage("f", fakePhone({ width: 0, height: 0 }).engine)).rejects.toMatchObject({ reason: "unreadable" });
    await expect(prepareImage("f", fakePhone({ width: 150, height: 150 }).engine)).rejects.toMatchObject({ reason: "too_small" });
    await expect(prepareImage("f", fakePhone({ width: 4000, height: 120 }).engine)).rejects.toMatchObject({ reason: "too_small" });
  });
  it("repeated preparation of the same capture gives the same result (retry-safe)", async () => {
    const a = await prepareImage("f", fakePhone({ width: 3024, height: 4032 }).engine); const b = await prepareImage("f", fakePhone({ width: 3024, height: 4032 }).engine);
    expect([a.width, a.height, a.bytes]).toEqual([b.width, b.height, b.bytes]);
  });
});

describe("what the customer is told", () => {
  const isApi = (e: unknown) => !!e && typeof (e as { status?: number }).status === "number";
  it("a network failure keeps the prepared photo and says to check the connection", () => {
    const o = describeSelfieFailure(new TypeError("Network request failed"), isApi); expect(o.keepPhoto).toBe(true); expect(o.message).toBe("Unable to upload. Please check your connection and try again.");
  });
  it("a temporary server problem or rate limit keeps the photo and never shows raw backend text", () => {
    for (const status of [500, 502, 503, 429]) { const o = describeSelfieFailure({ status, message: "SequelizeConnectionError at db:5432 stack trace" }, isApi); expect(o.keepPhoto, String(status)).toBe(true); expect(o.message).not.toMatch(/Sequelize|stack|db:5432/); }
  });
  it("a too-large photo or a rejected photo asks for a retake", () => {
    expect(describeSelfieFailure({ status: 413, message: "request entity too large" }, isApi)).toMatchObject({ keepPhoto: false, message: "That photo is too large. Please take it again." });
    expect(describeSelfieFailure({ status: 422, message: "We couldn't read that photo. Please take it again." }, isApi)).toMatchObject({ keepPhoto: false });
  });
});

describe("server-side image check (what the route requires of the prepared photo)", () => {
  const jpeg = (n: number) => { const b = Buffer.alloc(n, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[n - 2] = 0xff; b[n - 1] = 0xd9; return b.toString("base64"); };
  it("accepts a well-formed JPEG of any size from the minimum to the maximum", () => { for (const n of [1024, 50_000, 1_500_000, SERVER_MAX]) expect(checkSelfieBase64(jpeg(n)).ok, String(n)).toBe(true); });
  it("rejects missing, too small, too large, not base64, not a JPEG and truncated input, each with a reason", () => {
    const reasons = (v: unknown) => { const r = checkSelfieBase64(v); return r.ok ? "ok" : r.reason; };
    expect(reasons(undefined)).toBe("missing"); expect(reasons("")).toBe("missing"); expect(reasons(123)).toBe("missing");
    expect(reasons(jpeg(500))).toBe("too_small"); expect(reasons(jpeg(SERVER_MAX + 3000))).toBe("too_large");
    expect(reasons("data:image/jpeg;base64," + jpeg(2000))).toBe("not_base64"); expect(reasons("not base64!!" + "A".repeat(2000))).toBe("not_base64"); expect(reasons("A".repeat(2001))).toBe("not_base64");
    const png = Buffer.alloc(3000, 1); png[0] = 0x89; png[1] = 0x50; png[2] = 0x4e; expect(reasons(png.toString("base64"))).toBe("not_jpeg");
    const trunc = Buffer.alloc(3000, 7); trunc[0] = 0xff; trunc[1] = 0xd8; trunc[2] = 0xff; expect(reasons(trunc.toString("base64"))).toBe("truncated");
  });
  it("the app's budget (1.5 MB) is below the server's (2.25 MB), which is below the 3 MB body limit once base64-encoded", () => { expect(SELFIE_MAX_BYTES).toBeLessThan(SERVER_MAX); expect(Math.ceil(SERVER_MAX * 4 / 3)).toBeLessThan(3 * 1024 * 1024); });
});
