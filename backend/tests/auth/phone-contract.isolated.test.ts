import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
// The REAL app functions (the code the phone runs), and the REAL backend functions. Nothing here is re-implemented.
import { parsePhone, toCanonicalPhone, canonicalPhone, internationalDigits, phoneProblem } from "../../../src/lib/phoneCanonical";
import { normalizeNigerianMobile, structuralCanonical, parseNigerianMobile } from "../../src/lib/phone";

// Founder requirement: "08031234567", "8031234567", "2348031234567" and "+2348031234567" are ONE number, +2348031234567, everywhere, and nothing is ever duplicated, cut
// short or silently corrected. This file pins the contract on both sides and proves they cannot drift apart.
const SPELLINGS = (n10: string) => [`0${n10}`, n10, `234${n10}`, `+234${n10}`];
const NOISE = (s: string) => [s, ` ${s} `, s.replace(/(\d{3})(\d{3})(\d+)$/, "$1 $2 $3"), s.replace(/(\d{4})(\d{3})(\d+)$/, "$1-$2-$3"), `(${s.slice(0, 4)})${s.slice(4)}`];

describe("app: every supported spelling resolves to the one canonical number", () => {
  for (const n of ["8031234567", "7012345678", "9012345678", "8112345678", "8187654321"]) {
    it(`+234${n}`, () => {
      for (const s of SPELLINGS(n)) for (const v of NOISE(s)) { expect(toCanonicalPhone(v), JSON.stringify(v)).toBe(`+234${n}`); expect(parsePhone(v).ok).toBe(true); }
    });
  }
  it("the four examples from the product requirement", () => { for (const v of ["08031234567", "8031234567", "2348031234567", "+2348031234567"]) expect(toCanonicalPhone(v)).toBe("+2348031234567"); });
  it("a canonical number is unchanged (idempotent) and canonicalPhone() never damages a value the app already holds", () => {
    expect(canonicalPhone("+2348031234567")).toBe("+2348031234567");
    expect(canonicalPhone(canonicalPhone("08031234567"))).toBe("+2348031234567");
    expect(canonicalPhone("not a number")).toBe("not a number");           // unresolved values are returned as they were, never destroyed
  });
  it("the account-password digits are unchanged for every spelling (existing accounts keep working)", () => {
    for (const v of ["08031234567", "8031234567", "2348031234567", "+2348031234567"]) expect(internationalDigits(v)).toBe("2348031234567");
    expect(internationalDigits("garbage-0803")).toBe("2340803".replace(/^2340/, "234"));   // legacy fallback = the old digits-only derivation
  });
});

describe("app: rejects what must not be repaired (no truncation, no duplicated country code)", () => {
  const reject: [string, string][] = [
    ["", "empty"], ["   ", "empty"],
    ["0803123456", "wrong_length"], ["803123456", "wrong_length"], ["080312345678", "wrong_length"], ["80312345678", "wrong_length"], ["23480312345678", "wrong_length"],
    ["+234234803123456", "wrong_length"], ["234234803123456", "wrong_length"], ["+2340803123456", "not_mobile_range"], ["+234", "wrong_length"], ["234", "wrong_length"], ["0", "wrong_length"], ["+", "characters"],
    ["+14155550123", "foreign_country"], ["+233201234567", "foreign_country"], ["+447700900123", "foreign_country"],
    ["abc", "characters"], ["0803x1234567", "characters"], ["08031234567!", "characters"], ["++2348031234567", "characters"], ["+234-+803", "characters"],
    ["06031234567", "not_mobile_range"], ["1031234567", "not_mobile_range"], ["+2346031234567", "not_mobile_range"],
  ];
  for (const [v, reason] of reject) it(`${JSON.stringify(v)} -> ${reason}`, () => { const r = parsePhone(v); expect(r.ok).toBe(false); if (!r.ok) expect(r.reason).toBe(reason); });
  it("boundary around the displayed +234: typing 234 first is read as the country code, a lone trailing digit is not enough", () => {
    expect(toCanonicalPhone("2348031234567")).toBe("+2348031234567");
    expect(toCanonicalPhone("234803123456")).toBeNull();          // one digit short
    expect(toCanonicalPhone("23480312345678")).toBeNull();        // one digit long
    expect(toCanonicalPhone("8031234567")).toBe("+2348031234567");
    expect(toCanonicalPhone("2031234567")).toBeNull();            // 10 digits that do not start with a mobile digit (would otherwise look like 234 + 7 digits)
  });
  it("every rejection has a human message, except 'nothing typed yet'", () => {
    for (const [v] of reject) { const r = parsePhone(v); if (!r.ok && r.reason !== "empty") expect(phoneProblem(r), v).toMatch(/\S{3,}/); }
    expect(phoneProblem(parsePhone(""))).toBeNull();
  });
});

describe("parity: the app and the backend agree on every input", () => {
  // a deterministic corpus: every mobile-ish prefix x several subscriber tails x every spelling x noise, plus hostile strings
  const prefixes: string[] = []; for (const a of ["70", "80", "81", "90", "91"]) for (let d = 0; d <= 99; d++) prefixes.push(a + String(d).padStart(2, "0").slice(-2));
  const tails = ["1234567", "0000000", "9999999", "5550101"];
  const corpus: string[] = [];
  for (const p of prefixes.slice(0, 120)) for (const t of tails) for (const s of SPELLINGS(`${p.slice(0, 3)}${p.slice(3)}${t}`.slice(0, 10))) corpus.push(s, ` ${s} `);
  corpus.push("", " ", "0", "+", "++234", "abc", "08O31234567", "+234 803 123 4567", "00234803123456", "0803123456789012345", "+2348031234567 ext 5", "٠٨٠٣١٢٣٤٥٦٧", "８０３１２３４５６７");
  it("on structure the two parsers return the identical canonical number or both refuse", () => {
    for (const v of corpus) expect(toCanonicalPhone(v), JSON.stringify(v)).toBe(structuralCanonical(v));
  });
  it("whatever the backend accepts, the app accepts with the same result (the app is never stricter on structure than the server)", () => {
    for (const v of corpus) { const server = normalizeNigerianMobile(v); if (server) expect(toCanonicalPhone(v), v).toBe(server); }
  });
  it("the backend adds only the NUMBERING check on top (it may refuse a structurally fine number from an unassigned range, never the reverse)", () => {
    let numberingOnly = 0;
    for (const v of corpus) { const app = toCanonicalPhone(v); const server = normalizeNigerianMobile(v); if (app && !server) numberingOnly++; if (!app) expect(server, v).toBeNull(); }
    expect(numberingOnly).toBeGreaterThan(0);                       // the numbering layer is really doing something
  });
  it("numbering data: ranges verified against public tables on 2026-11-07 (see ledger): assigned 080x/081x/070x/090x/091x mobile blocks pass; 0900, 0917-0919, 0700, 0800 do not", () => {
    for (const ok of ["08031234567", "08051234567", "07061234567", "09011234567", "09131234567", "08161234567", "08171234567", "07020123456", "08190123456"]) expect(normalizeNigerianMobile(ok), ok).not.toBeNull();
    for (const no of ["09001234567", "09171234567", "09181234567", "09191234567", "07001234567", "08001234567", "08191234567".replace("0819123", "0819923")]) expect(parseNigerianMobile(no).ok, no).toBe(false);
  });
});

describe("guard: no second, hand-written phone transformation can creep back in", () => {
  const ROOT = path.join(__dirname, "..", "..", "..");
  const walk = (d: string, out: string[] = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (["node_modules", "dist", ".git"].includes(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else if (/\.tsx?$/.test(e.name)) out.push(p); } return out; };
  const files = [...walk(path.join(ROOT, "src")), ...walk(path.join(ROOT, "backend", "src")), path.join(ROOT, "App.tsx")];
  const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");
  it("no regular expression uses a bare letter where a backslash class was meant (the exact bug that broke sign-up: replace(/D/g, ...))", () => {
    const bad: string[] = [];
    for (const f of files) fs.readFileSync(f, "utf8").split(/\r?\n/).forEach((line, i) => { if (/\.(replace|replaceAll|split|match|test)\(\s*\/[dDsSwW]\+?\/[gimsuy]*/.test(line)) bad.push(`${rel(f)}:${i + 1}`); });
    expect(bad).toEqual([]);
  });
  it("only the two contract modules (and the Termii/provider wire formatters) build a +234 / 234 phone string", () => {
    const allowed = new Set(["src/lib/phoneCanonical.ts", "backend/src/lib/phone.ts", "backend/src/lib/notificationProviders.ts", "src/lib/phoneNumber.ts", "backend/src/lib/phoneNumber.ts", "src/lib/supportContact.ts", "backend/src/lib/supabaseSmsHook.ts"]);
    const offenders: string[] = [];
    for (const f of files) { if (allowed.has(rel(f))) continue; fs.readFileSync(f, "utf8").split(/\r?\n/).forEach((line, i) => { const code = line.replace(/\/\/.*$/, ""); if (/["'`]\+?234\$\{|["'`]\+234["'`]\s*\+|\+234\$\{/.test(code)) offenders.push(`${rel(f)}:${i + 1}: ${line.trim().slice(0, 90)}`); }); }
    expect(offenders).toEqual([]);
  });
  it("no phone input silently truncates what the customer typed (no .slice(0, 11) on a phone field)", () => {
    const hits: string[] = [];
    for (const rf of ["src/screens/onboarding/GetStartedScreen.tsx", "src/screens/account/ChangePhoneScreen.tsx", "src/screens/onboarding/VerifyNumberScreen.tsx"]) fs.readFileSync(path.join(ROOT, rf), "utf8").split(/\r?\n/).forEach((l, i) => { if (/slice\(\s*0\s*,\s*1[01]\s*\)/.test(l)) hits.push(`${rf}:${i + 1}`); });
    expect(hits).toEqual([]);
  });
  it("the sign-up and change-phone screens use the shared contract", () => {
    for (const rf of ["src/screens/onboarding/GetStartedScreen.tsx", "src/screens/account/ChangePhoneScreen.tsx", "src/screens/onboarding/VerifyNumberScreen.tsx"]) expect(fs.readFileSync(path.join(ROOT, rf), "utf8")).toMatch(/lib\/phoneCanonical/);
  });
});
