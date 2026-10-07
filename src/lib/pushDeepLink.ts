// Turns the backend's resolved deep link (GET /notifications/:id/deep-link,
// the same shape the inbox list returns) into a navigation target. Pure — no
// React Native imports — so the mapping is unit-testable.
//
// Anything unknown, malformed or missing falls back to the notification inbox:
// a tapped push must always land somewhere sensible, never crash or do nothing.

export type NavTarget =
  | { name: "TicketDetail"; params: { ticketId: string } }
  | { name: "GroupDashboard"; params: { groupId: string } }
  | { name: "EmergencyFund"; params: { groupId: string } }
  | { name: "MainTabs"; params: { screen: "Activity"; params: undefined } }
  | { name: "BvnNin"; params: undefined }
  | { name: "Security"; params: undefined }
  | { name: "NotificationInbox"; params: undefined };

const INBOX: NavTarget = { name: "NotificationInbox", params: undefined };

function nonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

export function navTargetForDeepLink(deepLink: unknown): NavTarget {
  if (!deepLink || typeof deepLink !== "object") return INBOX;
  const { screen, params } = deepLink as { screen?: unknown; params?: Record<string, unknown> | null };

  switch (screen) {
    case "TicketDetail":
      return nonEmptyString(params?.ticketId) ? { name: "TicketDetail", params: { ticketId: params!.ticketId as string } } : INBOX;
    case "GroupDashboard":
      return nonEmptyString(params?.groupId) ? { name: "GroupDashboard", params: { groupId: params!.groupId as string } } : INBOX;
    case "EmergencyFund":
      return nonEmptyString(params?.groupId) ? { name: "EmergencyFund", params: { groupId: params!.groupId as string } } : INBOX;
    case "Activity":
      return { name: "MainTabs", params: { screen: "Activity", params: undefined } };
    case "BvnNin":
      return { name: "BvnNin", params: undefined };
    case "Security":
      return { name: "Security", params: undefined };
    default:
      return INBOX;
  }
}
