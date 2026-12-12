import { SUPPORT_PHONE_DISPLAY } from "../lib/supportContact";
import { V1_SCOPE } from "../lib/v1Scope";

// Static help content for the in-app FAQ (Help & Support → FAQs).
//
// Deliberately plain text shipped with the app — no CMS, no backend. Answers only
// state things the product already says elsewhere (response times, the support
// line, how group savings rotates); anything that depends on a number that can
// change (fees, limits, cut-off times) is intentionally NOT quoted here — the
// app shows the real figure at the moment it applies. Founder: please read this
// once for tone/accuracy before launch (see docs/CHiUBA_REAL_DEVICE_TESTING.md).

export type FaqItem = { id: string; question: string; answer: string };
export type FaqSection = { title: string; items: FaqItem[] };

export const FAQ_SECTIONS: FaqSection[] = [
  {
    title: "ACCOUNT & SIGN-IN",
    items: [
      {
        id: "forgot-pin",
        question: "I forgot my PIN or can't sign in. What do I do?",
        answer:
          `On the sign-in screen, open the help option for sign-in problems — it walks you through your choices. If you're still stuck, call CHiUBA support on ${SUPPORT_PHONE_DISPLAY}. You can reach us this way even when you're signed out.`,
      },
      {
        id: "biometric",
        question: "Face ID or fingerprint isn't working.",
        answer:
          "You can always unlock with your PIN instead. If biometric unlock keeps failing, check that Face ID / fingerprint is set up in your phone's own settings, then try again.",
      },
    ],
  },
  {
    title: "TRANSFERS & PAYMENTS",
    items: [
      {
        id: "pending-transfer",
        question: "My transfer or payment is still pending. Should I send it again?",
        answer:
          "No — please don't send it again, or you may pay twice. Open Activity to see its current status. If a payment fails, the money is returned to your wallet. If you've been debited and see no result after some time, create a ticket and include the transaction reference.",
      },
      {
        id: "charged-twice",
        question: "I was charged twice, or money left my wallet but never arrived.",
        answer:
          "Create a ticket under Transactions & Payments and choose the matching issue (for example Double debit). Add the transaction reference — and a screenshot if you have one — so our team can trace it quickly.",
      },
      {
        id: "find-reference",
        question: "Where do I find a transaction reference?",
        answer: "Open Activity, tap the transaction, and its reference is shown in the details.",
      },
    ],
  },
  {
    title: "GROUP SAVINGS",
    items: [
      {
        id: "how-groups-work",
        question: "How does group savings work?",
        answer:
          "Everyone in the group contributes the agreed amount each cycle, and in each cycle one member receives the pooled money. The rotation continues until every member has received a payout. Your group's amount, schedule and payout order are shown in the group.",
      },
      {
        id: "missed-contribution",
        question: "What happens if I miss a contribution?",
        answer:
          "Contributing on time is what keeps the rotation fair for everyone. Missed contributions can affect your standing in the group and, if repeated, can lead to removal from it. If you're going to struggle to pay, tell your group leader and contact support early.",
      },
      ...(V1_SCOPE.emergencyFund ? [
        {
          id: "emergency-fund",
          question: "What is the Emergency Fund?",
          answer:
            "A small part of each contribution goes into the group's Emergency Fund. It exists to cover a shortfall so that the member whose turn it is still gets paid. You can see the fund inside your group.",
        },
      ] : []),
      {
        id: "leave-group",
        question: "Can I leave a group?",
        answer:
          "You can leave from the group's settings, but only before the group's cycle starts. Once contributions have begun, please reach out to your group leader.",
      },
    ],
  },
  {
    title: "GETTING HELP",
    items: [
      {
        id: "response-time",
        question: "How long does support take to reply?",
        answer: "We typically respond within 2–24 hours. You'll get a notification when we reply.",
      },
      {
        id: "track-ticket",
        question: "How do I check on my ticket?",
        answer:
          "Go to Help & Support → My Tickets. Tap a ticket to read our replies and to write back. You can also tap the notification when we reply to open it directly.",
      },
      {
        id: "what-to-include",
        question: "What should I include in a ticket?",
        answer:
          "Say what happened and when, the amount, and the transaction reference if there is one. A screenshot or receipt helps us fix things faster.",
      },
    ],
  },
];
