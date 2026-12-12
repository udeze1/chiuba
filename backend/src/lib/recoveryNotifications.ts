import crypto from "node:crypto";
import { supabase } from "./supabase";
import { notificationProviders } from "./notificationProviders";

// ── Customer messages for account recovery (lost number) ─────────────────────────────────────────────────────────────────────────────────────────────────
// Built on the existing provider abstraction (notificationProviders.sendSMS / sendPush). The standard notification engine can only reach an account's own attached channels; here the
// destinations include a number that is NOT yet attached to the account (the replacement number the requester proved), so a thin dispatcher with its own delivery record is used.
//
// WHO IS TOLD, AND WHY (see docs/launch/LOST_NUMBER_AND_IDENTITY_REVIEW_LEDGER.md, Task 2):
//   requester_sms : the REPLACEMENT number the requester verified. It tells the requester the true state of their request. It is not proof of who they are.
//   holder_sms    : the account's CURRENT number. If the real owner still holds it, this is their warning. It is NOT an independent channel: if that SIM is lost or swapped, the other
//                   person reads it. Copy therefore never contains anything an attacker could use, and nothing here is relied upon for safety.
//   holder_push   : the phone already bound to the account (device token). This is the only channel independent of the phone number, and only works if that phone is still with the owner.
// There is NO verified independent contact channel such as a real, verified email address (see the ledger): that gap is reported, not hidden.
//
// Guarantees: one row per (case, event, audience) makes every send idempotent; a failed send is recorded as failed (never as sent) and is retried at most 3 times; "provider_accepted" means the
// provider took the message, NOT that a phone received it; a failure here never changes a recovery decision; nothing sensitive (BVN/NIN, PIN, balances, evidence) is ever in a message.
export type RecoveryEvent = "request_ack" | "request_received" | "approved" | "rejected" | "completed";
type Audience = "requester_sms" | "holder_sms" | "holder_push";

// Draft wording, in plain language. NOT yet reviewed by compliance/legal (listed in the ledger); no message contains an amount, a name, an identity number or a link.
export const RECOVERY_COPY: Record<string, string> = {
  "request_ack:requester_sms": "Chiuba: we received your request. Your account is unchanged. For help, please contact Chiuba support.",
  "request_received:holder_sms": "Chiuba: someone asked to move your Chiuba account to a new phone number. Nothing has changed. If this was not you, call Chiuba support now.",
  "request_received:holder_push": "Someone asked to move your account to a new phone number. Nothing has changed. If this wasn't you, contact Chiuba support now.",
  "approved:requester_sms": "Chiuba: your request was approved. Open the app, choose Check my request, and finish within 24 hours. Your number has not changed yet.",
  "approved:holder_sms": "Chiuba: a request to move your account to a new phone number was approved. If this was not you, call Chiuba support now.",
  "approved:holder_push": "A request to move your account to a new phone number was approved. If this wasn't you, contact Chiuba support now.",
  "rejected:requester_sms": "Chiuba: we could not approve your request. Please contact Chiuba support. Your account is unchanged.",
  "completed:requester_sms": "Chiuba: your account now uses this number. Sign in with it and your existing PIN.",
  "completed:holder_sms": "Chiuba: the phone number on your account was changed. If this was not you, call Chiuba support immediately.",
  "completed:holder_push": "The phone number on your account was changed. If this wasn't you, contact Chiuba support immediately.",
};

// B2 (9 December 2026, built with the switch off): the owner's messages for a forgotten-PIN request FILED from a phone that is not bound. Only the three EXISTING events are used (the database restricts the
// event names, and a new name would need a migration), with their own wording; only the holder audiences matter (the claimant gives no number, so the requester audience is recorded as skipped). Nothing in a
// message names the claimant phone, an identity, a PIN or a link. Draft wording, NOT yet reviewed by compliance or legal.
export type RecoveryKind = "lost_number" | "forgot_pin";
export const FORGOT_PIN_COPY: Record<string, string> = {
  "request_received:holder_sms": "Chiuba: someone asked to reset the PIN on your Chiuba account from a new phone. Nothing has changed. If this was not you, call Chiuba support now.",
  "request_received:holder_push": "Someone asked to reset the PIN on your account from a new phone. Nothing has changed. If this wasn't you, contact Chiuba support now.",
  "approved:holder_sms": "Chiuba: a request to reset your PIN from a new phone was approved. If this was not you, call Chiuba support now.",
  "approved:holder_push": "A request to reset your PIN from a new phone was approved. If this wasn't you, contact Chiuba support now.",
  "completed:holder_sms": "Chiuba: your PIN was reset and a new phone was set up on your account. If this was not you, call Chiuba support immediately.",
  "completed:holder_push": "Your PIN was reset and a new phone was set up on your account. If this wasn't you, contact Chiuba support immediately.",
};

const AUDIENCES: Record<RecoveryEvent, Audience[]> = {
  request_ack: ["requester_sms"],
  request_received: ["holder_sms", "holder_push"],
  approved: ["requester_sms", "holder_sms", "holder_push"],
  rejected: ["requester_sms"],
  completed: ["requester_sms", "holder_sms", "holder_push"],
};

const mask = (p: string | null | undefined) => (p ? `${p.slice(0, 4)}******${p.slice(-3)}` : null);
const hash = (v: string) => crypto.createHash("sha256").update(v).digest("hex").slice(0, 24);

export type NotifyInput = {
  event: RecoveryEvent;
  caseId: string | null;
  userId: string | null;
  replacementPhone?: string | null;        // the verified replacement number (requester audience)
  holderPhone?: string | null;             // the account's number (holder audience); defaults to the account's current number
  kind?: RecoveryKind;                     // which wording to use; defaults to lost_number (every existing caller)
};

export type DeliveryOutcome = { audience: Audience; outcome: "sent" | "failed" | "skipped" | "duplicate" };

async function destinationFor(audience: Audience, input: NotifyInput): Promise<{ target: string | null; masked: string | null }> {
  if (audience === "requester_sms") return { target: input.replacementPhone ?? null, masked: mask(input.replacementPhone) };
  if (!input.userId) return { target: null, masked: null };
  if (audience === "holder_sms") {
    let phone = input.holderPhone ?? null;
    if (!phone) { const { data } = await supabase.from("users").select("phone_number").eq("id", input.userId).maybeSingle(); phone = (data as { phone_number?: string } | null)?.phone_number ?? null; }
    return { target: phone, masked: mask(phone) };
  }
  const { data } = await supabase.from("device_tokens").select("token").eq("user_id", input.userId).eq("active", true).order("last_seen_at", { ascending: false }).limit(1).maybeSingle();
  const token = (data as { token?: string } | null)?.token ?? null;
  return { target: token, masked: token ? "device" : null };
}

/** Tell the right people about a recovery event. Never throws and never changes a case: every outcome is recorded and returned. */
export async function notifyRecoveryEvent(input: NotifyInput): Promise<DeliveryOutcome[]> {
  const results: DeliveryOutcome[] = [];
  for (const audience of AUDIENCES[input.event]) {
    try {
      const copy = (input.kind === "forgot_pin" ? FORGOT_PIN_COPY : RECOVERY_COPY)[`${input.event}:${audience}`];
      if (!copy) { results.push({ audience, outcome: "skipped" }); continue; }
      const { target, masked } = await destinationFor(audience, input);
      // request_ack has no case: it is limited to one per number per hour, so it cannot be used to spam a number
      const key = input.event === "request_ack" ? `ack:${hash(input.replacementPhone ?? "")}:${new Date().toISOString().slice(0, 13)}` : `${input.caseId}:${input.event}:${audience}`;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: claim, error } = await (supabase as any).rpc("claim_recovery_notification", { p_dedupe_key: key, p_case_id: input.caseId, p_event: input.event, p_audience: audience, p_destination_masked: masked });
      if (error || !claim) { results.push({ audience, outcome: "failed" }); continue; }
      const c = claim as { outcome: string; id: string };
      if (c.outcome === "duplicate") { results.push({ audience, outcome: "duplicate" }); continue; }
      const record = (status: "provider_accepted" | "failed" | "skipped", ref: string | null, mock: boolean, err: string | null) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any).rpc("record_recovery_notification_result", { p_id: c.id, p_status: status, p_provider_reference: ref, p_mock: mock, p_error: err });
      if (!target) { await record("skipped", null, false, audience === "holder_push" ? "no device on file" : "no destination"); results.push({ audience, outcome: "skipped" }); continue; }
      try {
        const sent = audience === "holder_push"
          ? await notificationProviders.sendPush({ deviceToken: target, title: "Chiuba security", body: copy, priority: "high" })
          : await notificationProviders.sendSMS({ phoneNumber: target, message: copy });
        const mock = !!sent.providerReference && /-MOCK-/.test(sent.providerReference);
        if (sent.success) { await record("provider_accepted", sent.providerReference, mock, null); results.push({ audience, outcome: "sent" }); }
        else { await record("failed", sent.providerReference, mock, sent.failedReason ?? "provider refused"); results.push({ audience, outcome: "failed" }); }
      } catch (e) { await record("failed", null, false, e instanceof Error ? e.message : "send error"); results.push({ audience, outcome: "failed" }); }
    } catch (e) { console.error("[RECOVERY_NOTIFY] failed:", e instanceof Error ? e.message : e); results.push({ audience, outcome: "failed" }); }
  }
  return results;
}

/** Retry recorded failures (at most 3 attempts each, enforced by the database). Returns how many were attempted again. */
export async function retryFailedRecoveryNotifications(): Promise<number> {
  const { data } = await supabase.from("recovery_notifications").select("case_id, event").in("status", ["failed", "pending"]).lt("attempts", 3).limit(50);
  const rows = (data ?? []) as { case_id: string | null; event: RecoveryEvent }[];
  let n = 0;
  for (const caseId of [...new Set(rows.filter(r => r.case_id).map(r => r.case_id as string))]) {
    const { data: c } = await supabase.from("account_recovery_cases").select("user_id, replacement_phone, phone_at_open, kind").eq("id", caseId).maybeSingle();
    const cs = c as { user_id: string; replacement_phone: string | null; phone_at_open: string | null; kind?: string } | null;
    if (!cs) continue;
    for (const ev of new Set(rows.filter(r => r.case_id === caseId).map(r => r.event))) {
      if (ev === "request_ack") continue;
      const out = await notifyRecoveryEvent({ event: ev, caseId, userId: cs.user_id, replacementPhone: cs.replacement_phone, holderPhone: ev === "completed" && cs.kind !== "forgot_pin" ? cs.phone_at_open : null, kind: cs.kind === "forgot_pin" ? "forgot_pin" : "lost_number" });
      n += out.filter(o => o.outcome !== "duplicate").length;
    }
  }
  return n;
}
