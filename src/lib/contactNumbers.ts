import { normalizeNigerianMobile } from "./phoneNumber";

// Picking a recipient from the phone's contacts, for Airtime and Data.
//
// The system contact picker is used (a single-contact chooser run by the OS):
// the app never reads the whole address book. On iOS the picker needs no
// permission. On Android the contact it returns is read back through
// READ_CONTACTS, so that permission is requested first — and every refusal
// leaves the customer on the screen with manual entry untouched.
//
// Pure logic over an injected `contacts` module (no react-native import) so
// the permission / multi-number / no-number branches are unit-testable
// without a phone. The real module is wired in pickContact.ts.

export type PickedNumber = { label: string; number: string; display: string };

export type PickResult =
  | { kind: "picked"; name: string; numbers: PickedNumber[] } // one or more usable numbers
  | { kind: "no_number"; name: string }                       // contact has no Nigerian mobile number
  | { kind: "cancelled" }
  | { kind: "denied"; canAskAgain: boolean }                  // permission refused
  | { kind: "unavailable" };                                  // module/picker not usable on this build

type Permission = { granted: boolean; canAskAgain?: boolean };
type RawContact = { name?: string; firstName?: string; lastName?: string; phoneNumbers?: { number?: string; digits?: string; label?: string }[] };

export type ContactsModule = {
  getPermissionsAsync(): Promise<Permission>;
  requestPermissionsAsync(): Promise<Permission>;
  presentContactPickerAsync(): Promise<RawContact | null>;
};

export function numbersFromContact(contact: RawContact): PickedNumber[] {
  const seen = new Set<string>();
  const out: PickedNumber[] = [];
  for (const p of contact.phoneNumbers ?? []) {
    const normalized = normalizeNigerianMobile(p.number ?? p.digits ?? "");
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({ label: p.label ?? "mobile", number: normalized, display: normalized });
  }
  return out;
}

function contactName(c: RawContact): string {
  return c.name || [c.firstName, c.lastName].filter(Boolean).join(" ") || "this contact";
}

export async function pickContactWith(contacts: ContactsModule, platform: string): Promise<PickResult> {
  try {
    if (platform === "android") {
      let perm = await contacts.getPermissionsAsync();
      if (!perm.granted) {
        // "Don't ask again" (canAskAgain=false) cannot prompt — go straight to the Settings hint.
        if (perm.canAskAgain === false) return { kind: "denied", canAskAgain: false };
        perm = await contacts.requestPermissionsAsync();
        if (!perm.granted) return { kind: "denied", canAskAgain: perm.canAskAgain !== false };
      }
    }
    const contact = await contacts.presentContactPickerAsync();
    if (!contact) return { kind: "cancelled" };
    const numbers = numbersFromContact(contact);
    if (numbers.length === 0) return { kind: "no_number", name: contactName(contact) };
    return { kind: "picked", name: contactName(contact), numbers };
  } catch {
    return { kind: "unavailable" };
  }
}

