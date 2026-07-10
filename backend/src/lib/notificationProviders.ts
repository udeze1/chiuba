// Notification Channel Providers
// Mock mode active until real provider credentials are received — same
// discipline as vfd.ts: one interface, swappable implementation, never called
// directly from route or worker code (Section 3, Provider Abstraction).
//
// Provider plan (Section 11's gap analysis): Expo push service for push,
// a Nigeria-focused SMS provider (Termii or Africa's Talking) for SMS,
// WhatsApp Business API, and an email provider for the single
// compliance-driven use case (RL-11, policy updates). None are integrated
// yet — set each channel's *_MOCK_MODE=false and fill in the real call when
// its credentials arrive, exactly the same pattern VFD_MOCK_MODE already
// uses.

const PUSH_MOCK_MODE = process.env.PUSH_MOCK_MODE !== "false";
const SMS_MOCK_MODE = process.env.SMS_MOCK_MODE !== "false";
const WHATSAPP_MOCK_MODE = process.env.WHATSAPP_MOCK_MODE !== "false";
const EMAIL_MOCK_MODE = process.env.EMAIL_MOCK_MODE !== "false";

export type ChannelSendResult = {
  success:            boolean;
  providerReference:  string | null;
  status:             "sent" | "failed";
  failedReason:       string | null;
};

export type PushSendPayload = {
  deviceToken:  string;
  title:        string;
  body:         string;
  data?:        Record<string, unknown>;
};

export type SMSSendPayload = {
  phoneNumber:  string;
  message:      string;
};

export type WhatsAppSendPayload = {
  phoneNumber:  string;
  message:      string;
};

export type EmailSendPayload = {
  emailAddress:  string;
  subject:       string;
  body:          string;
};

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

    // TODO: Replace with real Expo push service call when expo-server-sdk is configured
    throw new Error("Push live mode not yet configured");
  },

  // SMS — Termii / Africa's Talking (provider TBD, Section 11 P0 gap)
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

    // TODO: Replace with real SMS provider call when a provider account exists
    throw new Error("SMS live mode not yet configured");
  },

  // WhatsApp — WhatsApp Business API (Section 11 P1 gap — Critical tier's
  // third rung; Push+SMS alone can carry launch while this is set up)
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

    // TODO: Replace with real WhatsApp Business API call when approved/configured
    throw new Error("WhatsApp live mode not yet configured");
  },

  // Email — single compliance-driven use case today (RL-11, policy updates).
  // Section 11 P1 gap — lowest priority of the four channels to integrate.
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

    // TODO: Replace with real email provider call when one is chosen
    throw new Error("Email live mode not yet configured");
  },
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
