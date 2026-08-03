import { PRIVACY_POLICY_CONTENT } from "./privacyPolicy";
import { TERMS_OF_SERVICE_CONTENT } from "./termsOfService";
import { GROUP_SAVINGS_TERMS_CONTENT } from "./groupSavingsTerms";
import { CONSUMER_RIGHTS_CONTENT } from "./consumerRights";
import { COOKIE_POLICY_CONTENT } from "./cookiePolicy";

export type LegalDocKey = "privacy" | "terms" | "group-savings" | "consumer-rights" | "cookies";

export const LEGAL_DOCUMENTS: Record<LegalDocKey, { title: string; content: string }> = {
  privacy: { title: "Privacy Policy", content: PRIVACY_POLICY_CONTENT },
  terms: { title: "Terms of Service", content: TERMS_OF_SERVICE_CONTENT },
  "group-savings": { title: "Group Savings Terms", content: GROUP_SAVINGS_TERMS_CONTENT },
  "consumer-rights": { title: "Your Rights on Chiuba", content: CONSUMER_RIGHTS_CONTENT },
  cookies: { title: "Cookie Policy", content: COOKIE_POLICY_CONTENT },
};
