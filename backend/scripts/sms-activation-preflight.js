#!/usr/bin/env node
// READ-ONLY activation preflight for Termii SMS / Supabase Send-SMS-hook. Makes NO network call, sends NOTHING, changes NOTHING, and never prints a secret:
// each variable is reported only as SET or EMPTY (plus a validity verdict for the non-secret format rules). Run it before and after the Sender ID is added.
//   node scripts/sms-activation-preflight.js [--env <path to .env>]
const fs = require("fs"), path = require("path");
const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; };
const envPath = path.resolve(arg("--env") || path.join(__dirname, "..", ".env"));
const env = { ...process.env };
if (fs.existsSync(envPath)) { for (const l of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m && env[m[1]] === undefined) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, ""); } }
else console.log(`(no env file at ${envPath}; reading the process environment only)`);
const set = (k) => !!env[k];
const row = (k, ok, note) => console.log(`  ${ok ? "OK     " : "MISSING"}  ${k.padEnd(34)} ${note}`);
const flag = (k) => `${k}=${env[k] === undefined || env[k] === "" ? "(unset: treated as mock)" : env[k]}`;

console.log("MODE FLAGS (not secrets)"); for (const k of ["SMS_MOCK_MODE", "EMAIL_MOCK_MODE", "PUSH_MOCK_MODE", "OTP_MOCK_MODE", "APP_ENV", "NODE_ENV"]) console.log("  " + flag(k));
const smsLive = env.SMS_MOCK_MODE === "false";
console.log(`\nSMS is currently: ${smsLive ? "LIVE (real messages would be sent)" : "MOCK (nothing real is sent)"}`);

console.log("\nVALUES NEEDED BEFORE SMS_MOCK_MODE=false (reported as set/empty only)");
const sid = env.TERMII_SENDER_ID, validSid = /^[A-Za-z0-9]{3,11}$/.test(sid || "");
row("TERMII_API_KEY", set("TERMII_API_KEY"), set("TERMII_API_KEY") ? "set" : "empty: Termii dashboard > Settings > API token");
row("TERMII_SENDER_ID", validSid, !sid ? "EMPTY: the one value still awaited (approved Sender ID)" : validSid ? "set and well-formed (3-11 letters/digits)" : "set but NOT well-formed (Termii rule: 3-11 letters or digits, no spaces)");
const baseOk = /^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/*$/.test((env.TERMII_BASE_URL || "").trim());
row("TERMII_BASE_URL", baseOk, baseOk ? "set (https host)" : "EMPTY or not an https host: copy YOUR account base URL from the Termii dashboard; there is NO default and none may be guessed");
row("SUPABASE_SEND_SMS_HOOK_SECRET", set("SUPABASE_SEND_SMS_HOOK_SECRET"), set("SUPABASE_SEND_SMS_HOOK_SECRET") ? "set" : "empty: shown once by Supabase when the Send SMS hook is created (starts v1,whsec_)");
const exp = Number(env.SMS_OTP_EXPIRY_MINUTES), validExp = Number.isInteger(exp) && exp >= 1 && exp <= 1440;
row("SMS_OTP_EXPIRY_MINUTES", validExp, validExp ? `set (${exp}): MUST equal Supabase Auth > Providers > Phone > OTP expiry, in minutes` : "empty or not a whole number 1-1440: must equal the Supabase OTP expiry in minutes");
console.log("\nOPTIONAL (defaults are safe)");
for (const [k, d] of [["TERMII_SMS_CHANNEL", "dnd (transactional; the DND route must be activated by Termii)"], ["TERMII_TIMEOUT_MS", "4000 (allowed 500-20000)"]]) console.log(`  ${k.padEnd(34)} ${set(k) ? "set" : "unset (default " + d + ")"}`);
console.log("\nAUTHENTICATION EMAIL (Supabase Send Email hook -> Termii Email Token; own switch AUTH_EMAIL_MOCK_MODE)");
console.log("  " + flag("AUTH_EMAIL_MOCK_MODE"));
row("TERMII_EMAIL_OTP_CONFIGURATION_ID", set("TERMII_EMAIL_OTP_CONFIGURATION_ID"), set("TERMII_EMAIL_OTP_CONFIGURATION_ID") ? "set" : "empty: the OTP email configuration made on the Termii dashboard");
row("SUPABASE_SEND_EMAIL_HOOK_SECRET", set("SUPABASE_SEND_EMAIL_HOOK_SECRET"), set("SUPABASE_SEND_EMAIL_HOOK_SECRET") ? "set" : "empty: shown once by Supabase when the Send Email hook is created");
console.log("\nNOTIFICATION EMAIL (Termii template email; NOT approved; separate switch EMAIL_MOCK_MODE)");
row("TERMII_EMAIL_CONFIGURATION_ID", set("TERMII_EMAIL_CONFIGURATION_ID"), set("TERMII_EMAIL_CONFIGURATION_ID") ? "set" : "empty");
row("TERMII_EMAIL_TEMPLATE_ID", set("TERMII_EMAIL_TEMPLATE_ID"), set("TERMII_EMAIL_TEMPLATE_ID") ? "set" : "empty: one template with ONE merge variable named content");
console.log("\nPHONE CHANGE");
console.log(`  PHONE_CHANGE_NATIVE_VERIFIED=${env.PHONE_CHANGE_NATIVE_VERIFIED || "(unset)"}  leave unset until the hook is proven to receive the NEW number on a disposable project`);
const authEmailLive = env.AUTH_EMAIL_MOCK_MODE === "false";
const missingEmail = authEmailLive ? [!set("TERMII_API_KEY") && "TERMII_API_KEY", !baseOk && "TERMII_BASE_URL", !set("TERMII_EMAIL_OTP_CONFIGURATION_ID") && "TERMII_EMAIL_OTP_CONFIGURATION_ID", !set("SUPABASE_SEND_EMAIL_HOOK_SECRET") && "SUPABASE_SEND_EMAIL_HOOK_SECRET"].filter(Boolean) : [];
const missing = [!set("TERMII_API_KEY") && "TERMII_API_KEY", !baseOk && "TERMII_BASE_URL", !validSid && "TERMII_SENDER_ID", !set("SUPABASE_SEND_SMS_HOOK_SECRET") && "SUPABASE_SEND_SMS_HOOK_SECRET", !validExp && "SMS_OTP_EXPIRY_MINUTES"].filter(Boolean);
console.log(`\nREADY FOR LIVE SMS: ${missing.length === 0 ? "yes (all four values present and well-formed); switching still needs the founder's explicit approval" : "NO. Still missing or malformed: " + missing.join(", ")}`);
console.log(`READY FOR LIVE AUTH EMAIL: ${authEmailLive ? (missingEmail.length ? "NO. Missing: " + missingEmail.join(", ") : "all values present") : "not switched on (AUTH_EMAIL_MOCK_MODE is not false)"}`);
console.log("This script did not contact Termii, Supabase or any network, and printed no secret.");
