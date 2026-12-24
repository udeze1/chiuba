import { Platform } from "react-native";
import { pickContactWith, type ContactsModule, type PickResult } from "./contactNumbers";

export type { PickResult, PickedNumber } from "./contactNumbers";

export async function pickContactNumber(): Promise<PickResult> {
  try {
    // `legacy` exposes the imperative picker; the root export's old names throw.
    const contacts = (await import("expo-contacts/legacy")) as unknown as ContactsModule;
    return await pickContactWith(contacts, Platform.OS);
  } catch {
    return { kind: "unavailable" };
  }
}
