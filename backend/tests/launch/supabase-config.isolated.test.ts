import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Evidence class: LOCAL FILE CHECK. Pins the CHiUBA decisions in the repository's local Supabase config so `supabase config push` or `supabase start` cannot silently reintroduce them:
// one-code email change (double_confirm_changes = false) and a 600-second email OTP expiry. It does NOT prove anything about the HOSTED project, which is changed only in the dashboard, and the phone OTP
// expiry has no key in this file (hosted dashboard or management API only).
const text = fs.readFileSync(path.resolve(__dirname, "../../../supabase/config.toml"), "utf8").replace(/\r\n/g, "\n");
const lines = text.split("\n");
const section = (name: string): string[] => {
  const start = lines.findIndex(l => l.trim() === `[${name}]`); expect(start, `[${name}] exists`).toBeGreaterThanOrEqual(0);
  const out: string[] = []; for (let i = start + 1; i < lines.length && !lines[i].trim().startsWith("["); i++) out.push(lines[i]); return out;
};
// the value of `key = value` among the section's non-comment lines, or null; comparison is on the trimmed text after "="
const value = (sec: string[], key: string): string | null => {
  for (const l of sec) { const t = l.trim(); if (t.startsWith("#")) continue; const eq = t.indexOf("="); if (eq > 0 && t.slice(0, eq).trim() === key) return t.slice(eq + 1).trim(); } return null;
};

describe("local Supabase auth config matches the founder decisions", () => {
  const email = section("auth.email");
  it("email change needs ONE code: double_confirm_changes is false", () => { expect(value(email, "double_confirm_changes")).toBe("false"); });
  it("email OTP expires after 600 seconds", () => { expect(value(email, "otp_expiry")).toBe("600"); });
  it("everything else in [auth.email] that the decisions rely on is unchanged", () => {
    expect(value(email, "enable_signup")).toBe("true"); expect(value(email, "enable_confirmations")).toBe("false"); expect(value(email, "secure_password_change")).toBe("false");
    expect(value(email, "otp_length")).toBe("6"); expect(value(email, "max_frequency")).toBe('"1s"');
  });
  it("phone sign-in config is untouched and no SMS provider or hook is switched on locally", () => {
    const sms = section("auth.sms"); expect(value(sms, "enable_signup")).toBe("false"); expect(value(sms, "enable_confirmations")).toBe("false"); expect(value(sms, "max_frequency")).toBe('"5s"');
    expect(value(section("auth.sms.twilio"), "enabled")).toBe("false"); expect(text).not.toMatch(/^\[auth\.hook\.(send_sms|send_email)\]/m);
  });
  it("the file carries no credential", () => { expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|whsec_|sk_live_|-----BEGIN/); });
});
