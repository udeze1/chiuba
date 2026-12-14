// ── Lock-screen privacy ─────────────────────────────────────────────────────
//
// Anything a phone shows on its lock screen — a push's title/body, an SMS, an
// email preview — is readable by whoever is holding the phone. The in-app
// inbox is behind login/PIN/biometric, so it keeps the full message; every
// channel that leaves the app gets a version with no monetary amounts.
//
// Only the *body text* is ever lock-screen visible: the push `data` payload
// carries just the notification id and is never displayed by Android or iOS.
// Names and context (who, which group, which biller) are deliberately kept —
// "Chibueze sent you a transfer" is useful and not financially sensitive.
// Hiding the entire notification (Android lockscreenVisibility=PRIVATE) would
// remove the name too, so redaction is done at the content level instead.
//
// Two layers:
//   1. LOCK_SCREEN_COPY — hand-written, natural wording for every template
//      that contains an amount, built from the same variables minus the amount.
//   2. A hard safety net — if anything that is about to leave the app still
//      looks like a money amount (a new template with no override, or an
//      amount smuggled into a variable such as a transaction description), it
//      is replaced wholesale with a generic line rather than risk leaking it.

export const GENERIC_LOCK_SCREEN_COPY = "You have a new update on CHiUBA — open the app for the details.";

// ₦ / NGN / N followed by a digit, or a currency word after a number.
const AMOUNT_PATTERN = /(?:₦|\bNGN\b|\bN)\s?\d|\d[\d,]*(?:\.\d+)?\s?(?:naira|NGN)\b/i;

export function containsAmount(text: string): boolean {
  return AMOUNT_PATTERN.test(text);
}

export const LOCK_SCREEN_COPY: Record<string, string> = {
  // Money movement
  "MM-01": "Money just landed in your wallet — ready when you are.",
  "MM-02": "That deposit didn’t quite land — try again, and if it happens twice, we’ll dig in with you.",
  "MM-03": "Your transfer to {recipient_name} is sent — all done.",
  "MM-04": "{sender_name} just sent you a transfer. It’s already in your wallet.",
  "MM-05": "That transfer didn’t quite make it — your balance was too low. Top up and it’ll go right through.",
  "MM-06": "Your withdrawal is on its way to your bank account.",
  "MM-07": "Your withdrawal didn’t complete, so we’ve put it straight back in your wallet.",
  "MM-08": "Your withdrawal is taking longer than usual. Our team is already on it — you’ll hear from us within the hour.",
  "MM-09": "Airtime sent to {phone_number} — all done.",
  "MM-11": "Your payment to {biller_name} went through — sorted.",
  "MM-12": "Your {biller_name} payment didn’t complete, so your money is back in your wallet.",
  "MM-14": "Your balance is running low — your next contribution is due {date}. Top up whenever works for you.",
  "MM-15": "That’s your first move on CHiUBA — done cleanly.",
  "MM-16": "A deposit just came in — your biggest yet.",
  "MM-18": "Your {month} summary is ready — open CHiUBA to see how it went.",
  "MM-19": "We found an issue with a recent transaction and put your money back in your wallet — no action needed from you.",
  "MM-22": "Your transaction is still processing — longer than usual, but it’s tracked and safe. We’ll update you shortly.",
  "MM-24": "That charge you flagged is resolved — your money is back in your wallet. Thank you for bearing with us.",
  "MM-25": "Your scheduled payment to {biller_name} went through, right on time.",
  "MM-26": "Your scheduled payment to {biller_name} didn’t quite make it — top up and we’ll retry it for you.",
  "MM-27": "Your {biller_name} payment didn’t go through. Nothing left your wallet — try again whenever you’re ready.",
  "MM-28": "That’s your first transfer on CHiUBA — sent to {recipient_name}, cleanly.",
  // Group savings
  "GS-04": "You paid into {group_name} ahead of schedule — already logged.",
  "GS-05": "Your contribution to {group_name} is in, right on schedule.",
  "GS-06": "Your contribution to {group_name} came in a little later than usual — it’s in, and you’re covered.",
  "GS-08": "You’re caught up on {group_name} — right back on track.",
  "GS-09": "Your contribution to {group_name} didn’t quite make it — try again before {date} and you’ll stay right on schedule.",
  "GS-10": "Your payout request for {group_name} is in — on its way to being processed.",
  "GS-11": "Your payout from {group_name} just landed. Thank you for seeing the cycle through.",
  "GS-12": "Your {group_name} payout didn’t quite go through — we’re already retrying, and you’ll hear from us shortly.",
  "GS-20": "Your Emergency Fund request is approved — it’s on its way. We’re glad we could help.",
  "GS-22": "Your Emergency Fund request has landed in your wallet.",
  "GS-23": "Your Emergency Fund payout is on its way.",
  "GS-24": "We had to reverse your Emergency Fund credit — open CHiUBA to see exactly what changed. We’re sorry for the disruption.",
  "GS-26": "{group_name} starts {date} — your first contribution is due then.",
  "GS-27": "Your turn in {group_name} is coming up in {days} days — your payout is heading your way.",
  "GS-35": "Your {group_name} contribution is due {date}. Plenty of time yet.",
  "GS-41": "That’s your first contribution to {group_name} — logged. You’re officially in the cycle.",
  "GS-42": "Your first payout just landed. Thank you for trusting the circle enough to see it through.",
  "GS-44": "Your group's Emergency Fund covered your missed contribution this cycle. You now owe it back — open CHiUBA to see how to settle it.",
  "GS-45": "{group_name}'s Emergency Fund covered {count} missed contribution(s) this cycle. Those members now owe the fund back.",
  "GS-46": "You still owe the Emergency Fund. It'll be deducted from your next payout — or settle it early from the Emergency Fund screen.",
  "GS-47": "You've fully repaid your Emergency Fund balance in {group_name}. Thank you for looking out for your group.",
  // Rewards
  "RW-01": "You’re {percent}% of the way to your {goal_name} goal — keep going.",
  "RW-02": "You just hit your {goal_name} goal — saved, exactly as planned.",
  "RW-03": "Your {goal_name} goal is set for {date}. Let’s get there.",
  "RW-05": "You just earned a reward for bringing {referred_name} to CHiUBA. Thank you for spreading the word.",
  "RW-06": "You earned cashback on your {biller_name} payment.",
};

function fill(copy: string, variables: Record<string, unknown>): string {
  return copy.replace(/\{(\w+)\}/g, (_m, key) => {
    const v = variables[key];
    return v === undefined || v === null || v === "" ? "—" : String(v);
  });
}

// What the phone's lock screen (push / SMS / WhatsApp / email) is allowed to say.
export function lockScreenSafeCopy(
  canonicalEventId: string | null | undefined,
  templateVariables: Record<string, unknown> | null | undefined,
  renderedCopy: string,
): string {
  const override = canonicalEventId ? LOCK_SCREEN_COPY[canonicalEventId] : undefined;
  const candidate = override ? fill(override, templateVariables ?? {}) : renderedCopy;
  return containsAmount(candidate) ? GENERIC_LOCK_SCREEN_COPY : candidate;
}
