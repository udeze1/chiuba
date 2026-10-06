import { Platform } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import { isBiometricLoginEnabled } from "./session";

// What the phone can read. iPhones have one or the other (Face ID / Touch ID);
// Android phones often report both a fingerprint sensor and face unlock.
export type BiometricKind = "face" | "fingerprint" | "both";

// Why biometric login is or isn't offered right now — shared by the Login
// screen (whether to show the button) and the Login Help screen (explaining
// the state in plain words), so the two can never disagree.
//   ready         hardware present, enrolled, and the user hasn't turned it off
//   disabled      the user turned it off in Security settings
//   no_hardware   this phone has no Face ID / fingerprint sensor
//   not_enrolled  sensor present but no face/finger enrolled in phone settings
export type BiometricStatus = { state: "ready" | "disabled" | "no_hardware" | "not_enrolled"; kind: BiometricKind };

// Uses each platform's own name: Face ID / Touch ID on iPhone, Face unlock /
// Fingerprint on Android, and a neutral "Biometrics" when Android offers both.
export function biometricLabel(kind: BiometricKind): string {
  if (kind === "both") return "Biometrics";
  if (kind === "face") return Platform.OS === "ios" ? "Face ID" : "Face unlock";
  return Platform.OS === "ios" ? "Touch ID" : "Fingerprint";
}

export function biometricNoun(kind: BiometricKind): string {
  return kind === "both" ? "fingerprint or face" : kind === "face" ? "face" : "fingerprint";
}

export async function getBiometricStatus(): Promise<BiometricStatus> {
  let kind: BiometricKind = "fingerprint";
  try {
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const hasFace = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    const hasFinger = types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT);
    kind = hasFace && hasFinger ? "both" : hasFace ? "face" : "fingerprint";
  } catch {
    // fall through with the default kind
  }
  try {
    if (!(await isBiometricLoginEnabled())) return { state: "disabled", kind };
    if (!(await LocalAuthentication.hasHardwareAsync())) return { state: "no_hardware", kind };
    if (!(await LocalAuthentication.isEnrolledAsync())) return { state: "not_enrolled", kind };
    return { state: "ready", kind };
  } catch {
    return { state: "no_hardware", kind };
  }
}
