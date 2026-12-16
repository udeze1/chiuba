// Notification Channel Providers
// Mock mode active until real provider credentials are received — same
// discipline as vfd.ts: one interface, swappable implementation, never called
// directly from route or worker code (Section 3, Provider Abstraction).
//
// Fixed provider decisions (Step 2 of the notification roadmap):
//   SMS   -> Termii
//   Email -> Termii (transactional email API)
//   Push  -> Expo push service
// WhatsApp has no provider decision yet and stays mock-only — Push+SMS
// already carry the Critical tier per the original architecture notes.
//
// Every real call below reads its credentials from process.env only — see
// .env.example for the full variable list and env.ts for the opt-in
// production boot checks (a channel's credentials are only required once
// that channel's own *_MOCK_MODE is explicitly set to "false").

import { supabase } from "./supabase";
import { normalizeNigerianMobile, toBareInternational } from "./phone";

const PUSH_MOCK_MODE = process.env.PUSH_MOCK_MODE !== "false";
const SMS_MOCK_MODE = process.env.SMS_MOCK_MODE !== "false";
const WHATSAPP_MOCK_MODE = process.env.WHATSAPP_MOCK_MODE !== "false";
const EMAIL_MOCK_MODE = process.env.EMAIL_MOCK_MODE !== "false";
// AUTHENTICATION email (Supabase Send Email hook -> Termii Email Token) has its OWN switch, so enabling it can never switch on the separate, unapproved notification-email channel above.
const AUTH_EMAIL_MOCK_MODE = process.env.AUTH_EMAIL_MOCK_MODE !== "false";

export type ChannelSendResult = {
  success:            boolean;
  providerReference:  string | null;
  status:             "sent" | "failed";
  failedReason:       string | null;
  /** SMS only. What the failure PROVES about the provider: "accepted" (Termii confirmed), "rejected" (the request was refused or never left this machine: SAFE to try again) or "unknown" (it may have reached Termii and been queued: NOT safe to send again automatically). Absent = not classified. */
  outcome?:           "accepted" | "rejected" | "unknown";
};

export type PushSendPayload = {
  deviceToken:  string;
  title:        string;
  body:         string;
  data?:        Record<string, unknown>;
  // Expo delivery priority. "high" wakes a dozing Android phone promptly;
  // used for Critical/High tier notifications.
  priority?:    "default" | "high";
};

export type SMSSendPayload = {
  phoneNumber:  string;
  message:      string;
  /** Optional tighter bound for one call (never looser than 20 s). The Supabase Send-SMS hook uses it to stay inside its 5-second total budget. */
  timeoutMs?:   number;
};

export type WhatsAppSendPayload = {
  phoneNumber:  string;
  message:      string;
};

export type AuthEmailCodePayload = {
  emailAddress: string;
  /** The 6-digit code SUPABASE generated. Never generated, stored, changed or verified here. */
  code:         string;
  timeoutMs?:   number;
};

export type EmailSendPayload = {
  emailAddress:  string;
  subject:       string;
  body:          string;
};

// Nigerian local format (0XXXXXXXXXX, the shape validated everywhere else in
// this codebase — see auth.ts's PHONE_REGEX) -> international without a
// leading '+' (234XXXXXXXXXX), the shape Termii's API documents.
export function toTermiiPhoneFormat(phone: string): string {
  if (phone.startsWith("0") && phone.length === 11) return `234${phone.slice(1)}`;
  if (phone.startsWith("+")) return phone.slice(1);
  return phone;
}

/**
 * The Termii account-specific base URL. Termii publishes no base URL for Nigeria ("your account has its own base URL shown on the dashboard"), so there is NO default: a guessed host would send an API key to an unconfirmed address.
 * https only (http is accepted for loopback so local fake servers work). Throws, so a real send fails closed with the reason.
 */
export function termiiBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const v = (env.TERMII_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!v) throw new Error("TERMII_BASE_URL is not set (copy it from the Termii dashboard; there is no default)");
  if (!/^(https:\/\/[A-Za-z0-9.-]+(:\d+)?|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/.test(v)) throw new Error("TERMII_BASE_URL must be an https host with no path");
  return v;
}

/** Termii sender IDs are alphanumeric, 3 to 11 characters (developers.termii.com/messaging-api and /sender-id). Anything else is refused locally instead of costing a request that Termii will reject ("Invalid Sender Id"). */

export function isValidTermiiSenderId(v: string | undefined | null): boolean { return typeof v === "string" && /^[A-Za-z0-9]{3,11}$/.test(v); }

/** Every Termii call is bounded: a stalled provider must not hang an OTP hook (Supabase gives a Send-SMS hook only a few seconds) or the notification worker. Default 4000 ms; TERMII_TIMEOUT_MS may set 500-20000. */
export function termiiTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.TERMII_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 500 && n <= 20000 ? n : 4000;
}
const isTimeout = (err: unknown) => err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
/** Network errors that prove NO bytes of the request reached Termii (name resolution, refused connection, unreachable network, TLS handshake refusal, connect timeout). Anything else (reset, closed socket, abort, timeout) is ambiguous. */
const NEVER_TRANSMITTED = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN"]);
export function requestNeverTransmitted(err: unknown): boolean { const c = (err as { cause?: { code?: unknown }; code?: unknown } | null)?.cause?.code ?? (err as { code?: unknown } | null)?.code; return typeof c === "string" && NEVER_TRANSMITTED.has(c); }
/** An HTTP answer that definitively means "refused, nothing queued": a client error from Termii's documented list (400, 401, 403, 404, 405, 422). 408, 429, 5xx and a 2xx without {code:"ok"} stay AMBIGUOUS. */
export function httpStatusIsDefinitiveRefusal(status: number): boolean { return status >= 400 && status < 500 && status !== 408 && status !== 429; }

/** Termii's own account of a message, by the message_id sendSMS returned. "accepted" is ALL a send result proves; only a delivery report proves "delivered". */
export type SMSDeliveryStatus = "delivered" | "failed" | "pending" | "unknown";

// Matches the `vfd` alias convention used elsewhere in the codebase.
export const notificationProviders = {
  // Push — Expo push service
  async sendPush(payload: PushSendPayload): Promise<ChannelSendResult> {
    if (PUSH_MOCK_MODE) {
      await delay(200);
      return {
        success: true,
        providerReference: `PUSH-MOCK-${Date.now()}`,
        status: "sent",
        failedReason: null,
      };
    }

    try {
      // EXPO_ACCESS_TOKEN is optional — only needed if this Expo project has
      // "Enhanced Security" (access-token-gated push) turned on. Most
      // projects don't, so its absence is never treated as a config error.
      const accessToken = process.env.EXPO_ACCESS_TOKEN;

      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Accept-Encoding": "gzip, deflate",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          to: payload.deviceToken,
          title: payload.title,
          body: payload.body,
          data: payload.data ?? {},
          // Without `sound` an iPhone shows the banner silently; `channelId`
          // targets the "default" Android channel the app creates at startup.
          sound: "default",
          channelId: "default",
          priority: payload.priority ?? "default",
        }),
      });

      const json = await response.json().catch(() => null) as { data?: { status?: string; id?: string; message?: string; details?: { error?: string } } } | null;
      const ticket = json?.data;

      if (!response.ok || !ticket || ticket.status !== "ok") {
        // Expo reports an uninstalled/unregistered device explicitly — deactivate
        // that token so the queue stops selecting it (fetchDeliveryTarget only
        // reads active=true rows). Never deletes; the row stays for history.
        if (ticket?.details?.error === "DeviceNotRegistered") {
          await supabase.from("device_tokens").update({ active: false }).eq("token", payload.deviceToken)
            .then(() => undefined, () => undefined);
        }
        return {
          success: false,
          providerReference: null,
          status: "failed",
          failedReason: ticket?.message ?? `Expo push send failed (HTTP ${response.status})`,
        };
      }

      return { success: true, providerReference: ticket.id ?? null, status: "sent", failedReason: null };
    } catch (err) {
      return { success: false, providerReference: null, status: "failed", failedReason: (err as Error).message };
    }
  },

  // Push receipts — Expo reports the real outcome of a ticket later. Keyed by
  // ticket id; tickets Expo has no receipt for yet are simply absent.
  async getPushReceipts(ticketIds: string[]): Promise<Record<string, { status: "ok" | "error"; message?: string; error?: string }>> {
    if (PUSH_MOCK_MODE || ticketIds.length === 0) return {};
    try {
      const accessToken = process.env.EXPO_ACCESS_TOKEN;
      const out: Record<string, { status: "ok" | "error"; message?: string; error?: string }> = {};
      for (let i = 0; i < ticketIds.length; i += 1000) {
        const response = await fetch("https://exp.host/--/api/v2/push/getReceipts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json", "Accept": "application/json",
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({ ids: ticketIds.slice(i, i + 1000) }),
        });
        const json = await response.json().catch(() => null) as { data?: Record<string, { status?: string; message?: string; details?: { error?: string } }> } | null;
        for (const [id, r] of Object.entries(json?.data ?? {})) {
          out[id] = r.status === "ok"
            ? { status: "ok" }
            : { status: "error", message: r.message, error: r.details?.error };
        }
      }
      return out;
    } catch (err) {
      console.error("[PUSH_RECEIPTS] getReceipts failed:", (err as Error).message);
      return {};
    }
  },

  // SMS — Termii
  async sendSMS(payload: SMSSendPayload): Promise<ChannelSendResult> {
    if (SMS_MOCK_MODE) {
      await delay(300);
      return {
        success: true,
        providerReference: `SMS-MOCK-${Date.now()}`,
        status: "sent",
        failedReason: null,
      };
    }

    const apiKey = process.env.TERMII_API_KEY;
    const senderId = process.env.TERMII_SENDER_ID;

    if (!apiKey) throw new Error("TERMII_API_KEY is not set");
    if (!senderId) {
      // Sender ID is still pending approval as of this writing — fail
      // closed with a specific, actionable reason instead of attempting a
      // call Termii would reject anyway. Once approved, only this env var
      // needs to be filled in; nothing else here changes.
      return {
        success: false,
        providerReference: null,
        status: "failed",
        failedReason: "TERMII_SENDER_ID not configured — Sender ID approval pending",
        outcome: "rejected",
      };
    }

    if (!isValidTermiiSenderId(senderId)) {
      return { success: false, providerReference: null, status: "failed", failedReason: "TERMII_SENDER_ID is not a valid Termii sender ID (3 to 11 letters or digits, no spaces)", outcome: "rejected" };
    }
    // CHiUBA is Nigeria-only: the number must be a real Nigerian mobile in any of the stored forms (0..., 234..., +234...). Anything else is refused BEFORE a request is made (no cost, no message to a wrong number).
    const e164 = normalizeNigerianMobile(payload.phoneNumber);
    if (!e164) return { success: false, providerReference: null, status: "failed", failedReason: "The phone number is not a valid Nigerian mobile number; nothing was sent", outcome: "rejected" };

    const callTimeout = Number.isFinite(payload.timeoutMs) && (payload.timeoutMs as number) >= 500 ? Math.min(payload.timeoutMs as number, termiiTimeoutMs(), 20000) : termiiTimeoutMs();
    let submitted = false;   // true from the moment fetch() is called: before it, nothing can have reached Termii
    try {
      const baseUrl = termiiBaseUrl();
      submitted = true;
      const response = await fetch(`${baseUrl}/api/sms/send`, {
        method: "POST",
        signal: AbortSignal.timeout(callTimeout),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: apiKey,
          to: toBareInternational(e164),
          from: senderId,
          sms: payload.message,
          type: "plain",
          // Termii's official docs (developer.termii.com/messaging-api, checked 2026-11-06): "generic" is for promotional messages and numbers NOT on DND,
          // does not deliver to DND numbers, and MTN delivers nothing on it 8PM-8AM WAT. OTPs and account notices are transactional and must reach everyone at
          // any hour, so the default is "dnd" (Termii must activate the DND route on the account). Overridable via TERMII_SMS_CHANNEL.
          channel: process.env.TERMII_SMS_CHANNEL || "dnd",
        }),
      });

      const data = await response.json().catch(() => null) as { code?: string; message_id?: string; message?: string } | null;

      if (!response.ok || !data || data.code !== "ok") {
        return {
          success: false,
          providerReference: null,
          status: "failed",
          failedReason: data?.message ?? `Termii SMS send failed (HTTP ${response.status})`,
          outcome: httpStatusIsDefinitiveRefusal(response.status) ? "rejected" : "unknown",
        };
      }

      return { success: true, providerReference: data.message_id ?? null, status: "sent", failedReason: null, outcome: "accepted" };
    } catch (err) {
      // A timeout does NOT prove the message was not accepted: Termii may have queued it. The reason says so, so nobody reads "failed" as "certainly not sent".
      if (isTimeout(err)) return { success: false, providerReference: null, status: "failed", failedReason: `Termii SMS send timed out after ${callTimeout} ms (the message may still have been accepted)`, outcome: "unknown" };
      return { success: false, providerReference: null, status: "failed", failedReason: (err as Error).message, outcome: !submitted || requestNeverTransmitted(err) ? "rejected" : "unknown" };
    }
  },

  // SMS delivery status — Termii's report (GET /api/sms/inbox?message_id=). Never throws; "unknown" when Termii has no report (or in mock mode), which must NOT be read as delivered.
  async getSMSDeliveryStatus(messageId: string): Promise<{ status: SMSDeliveryStatus; raw: string | null }> {
    const apiKey = process.env.TERMII_API_KEY;
    if (SMS_MOCK_MODE || !apiKey || !messageId) return { status: "unknown", raw: null };
    try {
      const baseUrl = termiiBaseUrl();
      const response = await fetch(`${baseUrl}/api/sms/inbox?api_key=${encodeURIComponent(apiKey)}&message_id=${encodeURIComponent(messageId)}`, { signal: AbortSignal.timeout(termiiTimeoutMs()) });
      const data = await response.json().catch(() => null) as unknown;
      const row = (Array.isArray(data) ? data[0] : (data as { data?: unknown[] } | null)?.data?.[0]) as { status?: string } | undefined;
      const raw = row?.status ?? null; if (!raw) return { status: "unknown", raw: null };
      const v = raw.toLowerCase();
      return { status: /deliver/.test(v) && !/undeliver|not/.test(v) ? "delivered" : /fail|reject|undeliver|expired|dnd/.test(v) ? "failed" : /pend|sent|queue|process/.test(v) ? "pending" : "unknown", raw };
    } catch { return { status: "unknown", raw: null }; }
  },

  // Authentication email code — Termii Email Token API (developers.termii.com/email-token, read 14 Dec 2026): POST /api/email/otp/send with api_key, email_address, code (the CALLER supplies it)
  // and email_configuration_id (the OTP email configuration made on the Termii dashboard). Termii does not verify these codes; Supabase does. Success is ACCEPTANCE only. Never throws.
  async sendAuthEmailCode(payload: AuthEmailCodePayload): Promise<ChannelSendResult> {
    if (AUTH_EMAIL_MOCK_MODE) { await delay(50); return { success: true, providerReference: `AUTHEMAIL-MOCK-${Date.now()}`, status: "sent", failedReason: null }; }
    const apiKey = process.env.TERMII_API_KEY, configurationId = process.env.TERMII_EMAIL_OTP_CONFIGURATION_ID;
    if (!apiKey) return { success: false, providerReference: null, status: "failed", failedReason: "TERMII_API_KEY is not set" };
    if (!configurationId) return { success: false, providerReference: null, status: "failed", failedReason: "TERMII_EMAIL_OTP_CONFIGURATION_ID is not set" };
    if (!/^[0-9]{6}$/.test(payload.code)) return { success: false, providerReference: null, status: "failed", failedReason: "The code is not a 6-digit Supabase code; nothing was sent" };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.emailAddress) || payload.emailAddress.length > 254) return { success: false, providerReference: null, status: "failed", failedReason: "The email address is not valid; nothing was sent" };
    const callTimeout = Number.isFinite(payload.timeoutMs) && (payload.timeoutMs as number) >= 500 ? Math.min(payload.timeoutMs as number, termiiTimeoutMs(), 20000) : termiiTimeoutMs();
    try {
      const baseUrl = termiiBaseUrl();
      const response = await fetch(`${baseUrl}/api/email/otp/send`, {
        method: "POST", signal: AbortSignal.timeout(callTimeout), headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: apiKey, email_address: payload.emailAddress, code: payload.code, email_configuration_id: configurationId }),
      });
      const data = await response.json().catch(() => null) as { code?: string; message_id?: string; message?: string } | null;
      if (!response.ok || !data || data.code !== "ok") return { success: false, providerReference: null, status: "failed", failedReason: data?.message ?? `Termii email code send failed (HTTP ${response.status})` };
      return { success: true, providerReference: data.message_id ?? null, status: "sent", failedReason: null };
    } catch (err) {
      if (isTimeout(err)) return { success: false, providerReference: null, status: "failed", failedReason: `Termii email code send timed out after ${callTimeout} ms (the message may still have been accepted)` };
      return { success: false, providerReference: null, status: "failed", failedReason: "Termii email code request failed" };
    }
  },

  // WhatsApp — no provider decision made yet (Step 2 of the notification
  // roadmap only fixed SMS/Email/Push). Stays mock-only; Push+SMS already
  // carry the Critical tier per the original architecture notes.
  async sendWhatsApp(payload: WhatsAppSendPayload): Promise<ChannelSendResult> {
    if (WHATSAPP_MOCK_MODE) {
      await delay(300);
      return {
        success: true,
        providerReference: `WHATSAPP-MOCK-${Date.now()}`,
        status: "sent",
        failedReason: null,
      };
    }

    throw new Error("WhatsApp live mode not yet configured — no provider decision has been made for this channel");
  },

  // Email — Termii (transactional email API). Documented as a
  // template-driven API: Termii's own dashboard-created template supplies
  // the merge fields, referenced here by TERMII_EMAIL_TEMPLATE_ID +
  // TERMII_EMAIL_CONFIGURATION_ID. This codebase's own template rendering
  // (notificationTemplates.ts) already produced the final text before this
  // function is ever called — the Termii-side template only needs to be a
  // thin wrapper with a single merge field for that already-rendered
  // content (see the Step 2 summary for the exact dashboard setup needed;
  // it can't be done from here, and the merge-field name below ("content")
  // is a placeholder that must match whatever the real dashboard template
  // defines).
  async sendEmail(payload: EmailSendPayload): Promise<ChannelSendResult> {
    if (EMAIL_MOCK_MODE) {
      await delay(300);
      return {
        success: true,
        providerReference: `EMAIL-MOCK-${Date.now()}`,
        status: "sent",
        failedReason: null,
      };
    }

    const apiKey = process.env.TERMII_API_KEY;
    const configurationId = process.env.TERMII_EMAIL_CONFIGURATION_ID;
    const templateId = process.env.TERMII_EMAIL_TEMPLATE_ID;

    if (!apiKey) throw new Error("TERMII_API_KEY is not set");
    if (!configurationId || !templateId) {
      return {
        success: false,
        providerReference: null,
        status: "failed",
        failedReason: "Termii email configuration incomplete — TERMII_EMAIL_CONFIGURATION_ID and TERMII_EMAIL_TEMPLATE_ID must both be set",
      };
    }

    try {
      const baseUrl = termiiBaseUrl();
      const response = await fetch(`${baseUrl}/api/templates/send-email`, {
        method: "POST",
        signal: AbortSignal.timeout(termiiTimeoutMs()),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: apiKey,
          email_configuration_id: configurationId,
          template_id: templateId,
          email: payload.emailAddress,
          subject: payload.subject,
          variables: { content: payload.body },
        }),
      });

      const data = await response.json().catch(() => null) as { code?: string; message_id?: string; message?: string } | null;

      if (!response.ok || !data || data.code !== "ok") {
        return {
          success: false,
          providerReference: null,
          status: "failed",
          failedReason: data?.message ?? `Termii email send failed (HTTP ${response.status})`,
        };
      }

      return { success: true, providerReference: data.message_id ?? null, status: "sent", failedReason: null };
    } catch (err) {
      if (isTimeout(err)) return { success: false, providerReference: null, status: "failed", failedReason: `Termii email send timed out after ${termiiTimeoutMs()} ms (the message may still have been accepted)` };
      return { success: false, providerReference: null, status: "failed", failedReason: (err as Error).message };
    }
  },
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
