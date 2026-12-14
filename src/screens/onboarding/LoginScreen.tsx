import { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
  Alert,
  type TextInputInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as LocalAuthentication from "expo-local-authentication";
import type { RootStackScreenProps } from "../../navigation/types";
import {
  verifyPin as verifyStoredPin,
  getSession,
  clearSession,
  getDisplayName,
  saveDisplayName,
  getPinLockState,
  recordPinFailure,
  resetPinFailures,
} from "../../lib/session";
import { ensureDeviceBound } from "../../lib/deviceKey";
import { apiRequest } from "../../lib/apiClient";
import { proveAccountPin } from "../../lib/pinApi";
import { pinChangedElsewhereMessage } from "../../lib/pinFlow";
import { fetchOnboardingStatus } from "../../lib/onboardingStatus";
import { gateWhenDeviceCheckSkipped } from "../../lib/onboardingDecision";
import { getBiometricStatus, biometricLabel, type BiometricStatus } from "../../lib/biometric";
import { UserAvatar } from "../../components/UserAvatar";
import { ChiubaLogoMark } from "../../components/branding/ChiubaLogoMark";
import { useLoginActions } from "./useLoginActions";
import { usePinLength } from "../../lib/pinPolicy";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { radius, glowShadow } from "../../theme/spacing";


// "+2348031234567" → "0803 **** 567". Accepts +234… or 0… forms; anything that
// isn't a recognisable Nigerian number is shown only as its last 3 digits.
function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const local = digits.startsWith("234") ? `0${digits.slice(3)}` : digits;
  if (local.length !== 11) return local.length >= 3 ? `•••• ${local.slice(-3)}` : "";
  return `${local.slice(0, 4)} **** ${local.slice(-3)}`;
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function LoginScreen({ navigation, route }: RootStackScreenProps<"Login">) {
  const { tokens } = useTheme();
  const PIN_LENGTH = usePinLength();                  // 6 for a 6-digit Login PIN, 4 for a PIN made before the change
  const { startPinReset, switchAccount } = useLoginActions(navigation);

  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [hasSession, setHasSession] = useState<boolean | null>(null); // null = still checking
  const [biometric, setBiometric] = useState<BiometricStatus | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const inputRef = useRef<TextInputInstance>(null);
  const biometricBusy = useRef(false);
  // True from launch until the automatic Face ID attempt has finished. While it
  // runs the screen shows only the account identity (no PIN pad flashing behind
  // the system prompt); a failed / cancelled attempt reveals the PIN entry.
  const [autoPrompting, setAutoPrompting] = useState(true);

  const locked = lockedUntil !== null && lockedUntil > now;

  // Whose account is this? The phone comes from the saved session; the real name
  // from the on-device cache of the account's own profile. If this phone has no
  // cached name yet (first launch after this update), fetch it once from the
  // account's own /auth/me — best effort, never blocking the PIN pad.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const session = await getSession();
      if (cancelled) return;
      setHasSession(!!session);
      setPhone(session?.phone ?? null);
      if (!session) return;

      const cached = await getDisplayName();
      if (cancelled) return;
      if (cached) {
        setName(cached);
      } else {
        try {
          const res = await apiRequest<{ profile?: { fullName?: string | null } }>("/auth/me");
          const fetched = res.profile?.fullName?.trim();
          if (fetched && !cancelled) {
            setName(fetched);
            saveDisplayName(fetched).catch(() => undefined);
          }
        } catch {
          // Offline / expired — the screen simply shows the number alone.
        }
      }

      const lock = await getPinLockState();
      if (!cancelled) setLockedUntil(lock.lockedUntil);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Tick once a second only while a lock is counting down.
  useEffect(() => {
    if (!locked) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [locked]);

  useEffect(() => {
    if (lockedUntil !== null && lockedUntil <= now) {
      setLockedUntil(null);
      setError("");
    }
  }, [lockedUntil, now]);

  // CBN device binding: confirm (or, for an account's first launch of this
  // version, establish) this phone as the account's bound device on every unlock.
  // If the account is bound to a different phone, the stored session is stale —
  // sign out and send the user through the OTP sign-in, which is the only way
  // to move an account to a new device.
  // typedPin: the PIN the customer just typed (already accepted by this phone's own copy). It is proven to the server too, so money can move in this session. With biometrics there is no
  // typed PIN: if this sign-in session has not yet proven the PIN to the server, the PIN screen opens instead.
  const proceedToApp = useCallback(async (typedPin?: string) => {
    const bound = await ensureDeviceBound();
    if (bound === "skipped") {
      // G1: the device check could not be completed (no network, or a secure-store fault). Go on ONLY if the server answers and says this session is not waiting to replace the bound phone; no answer is a retry, never an entry.
      const gate = gateWhenDeviceCheckSkipped((await fetchOnboardingStatus()).status);
      if (gate === "retry") { setError("We couldn't check this phone with Chiuba. Please check your connection and try again."); return; }
      if (gate === "enter_pin") { navigation.replace("EnterPin"); return; }
    }
    if (bound === "verification_required") {
      // G1: a session that is waiting to replace the bound phone is sent to the PIN screen, not signed out into an unlock loop.
      if ((await fetchOnboardingStatus()).status?.deviceReplacementPending === true) { navigation.replace("EnterPin"); return; }
      await clearSession();
      Alert.alert(
        "Verify this device",
        "Your account is active on another phone. For your security, sign in again with a verification code to use Chiuba on this phone.",
        [{ text: "OK", onPress: () => navigation.reset({ index: 0, routes: [{ name: "GetStarted" }] }) }],
      );
      return;
    }
    if (typedPin) {
      const out = await proveAccountPin(typedPin, true);
      if (out.kind === "wrong") { setError(pinChangedElsewhereMessage); navigation.replace("EnterPin"); return; }          // changed on another phone: this phone's copy is out of date
      if (out.kind === "locked") { setError(out.message); return; }
      if (out.kind === "needs_reset") { navigation.replace("EnterPin"); return; }
      if (out.kind === "verified" && out.upgradeRequired) { await resetPinFailures(); navigation.replace("UpgradePin"); return; }      // legacy 4-digit Login PIN: offer the 6-digit upgrade (skippable)
      // "error" (server unreachable): let the customer in; the server still refuses every money request until the PIN is proven, and the app then opens the PIN screen.
    } else {
      const { status } = await fetchOnboardingStatus();
      if (status?.deviceReplacementPending === true) { navigation.replace("EnterPin"); return; }
      if (status && status.stage === "complete" && !(status.pinEnrolled && status.pinVerifiedThisSession)) { navigation.replace("EnterPin"); return; }
    }
    await resetPinFailures();
    navigation.replace("MainTabs", { screen: "Home" });
  }, [navigation]);

  const triggerBiometric = useCallback(async () => {
    if (biometricBusy.current) return;
    biometricBusy.current = true;
    try {
      const status = await getBiometricStatus();
      setBiometric(status);
      if (status.state !== "ready") {
        inputRef.current?.focus();
        return;
      }
      const session = await getSession();
      if (!session) return; // no saved session on this device — nothing to unlock

      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "Log in to Chiuba",
        fallbackLabel: "Use PIN",
        cancelLabel: "Use PIN",
        // Fall back to CHiUBA's own PIN — not the phone's passcode — when Face ID
        // can't verify or the user cancels.
        disableDeviceFallback: true,
      });
      if (result.success) {
        setVerifying(true);
        try {
          await proceedToApp();
        } finally {
          setVerifying(false);
        }
        return;
      }
      // The user backing out of the prompt is a choice, not a failure.
      if (result.error !== "user_cancel" && result.error !== "system_cancel" && result.error !== "app_cancel" && result.error !== "user_fallback") {
        setError(
          result.error === "lockout"
            ? `${biometricLabel(status.kind)} is locked on this phone for now. Enter your PIN instead.`
            : `${biometricLabel(status.kind)} didn't work. Enter your PIN instead.`,
        );
      }
      inputRef.current?.focus();
    } catch {
      setError("Biometric login isn't available right now. Enter your PIN instead.");
      inputRef.current?.focus();
    } finally {
      biometricBusy.current = false;
    }
  }, [proceedToApp]);

  // First load: work out biometric availability and, if it's ready, offer it
  // immediately (the same auto-prompt as before). Otherwise go straight to the PIN.
  useEffect(() => {
    getBiometricStatus().then(async (status) => {
      setBiometric(status);
      if (status.state === "ready") {
        await triggerBiometric(); // success navigates into the app; failure/cancel falls through to the PIN
      } else {
        setTimeout(() => inputRef.current?.focus(), 350);
      }
      setAutoPrompting(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The Help screen can ask for Face ID to start straight away.
  const biometricRequest = route.params?.biometricRequest;
  useEffect(() => {
    if (biometricRequest) triggerBiometric();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [biometricRequest]);

  async function handleLogin() {
    if (pin.length !== PIN_LENGTH || verifying || locked) return;
    setError("");
    setVerifying(true);
    try {
      const session = await getSession();
      if (!session) {
        setHasSession(false);
        setPin("");
        return;
      }

      const lock = await getPinLockState();
      if (lock.lockedUntil) {
        setLockedUntil(lock.lockedUntil);
        setNow(Date.now());
        setPin("");
        return;
      }

      if (await verifyStoredPin(pin)) {
        await proceedToApp(pin);
        return;
      }

      const after = await recordPinFailure();
      setPin("");
      if (after.lockedUntil) {
        setLockedUntil(after.lockedUntil);
        setNow(Date.now());
        setError("");
      } else {
        setError(
          after.attemptsLeft === 1
            ? "Wrong PIN. 1 attempt left before a short lock."
            : `Wrong PIN. ${after.attemptsLeft} attempts left.`,
        );
        inputRef.current?.focus();
      }
    } catch {
      setError("Something went wrong on this phone. Please try again.");
    } finally {
      setVerifying(false);
    }
  }

  const canSubmit = pin.length === PIN_LENGTH && !verifying && !locked;
  const firstName = name?.split(/\s+/)[0] ?? null;
  const showBiometricLink = biometric?.state === "ready" && hasSession !== false;
  const maskedPhone = phone ? maskPhone(phone) : "";

  // ── No saved account on this phone ─────────────────────────────────────────
  if (hasSession === false) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
        <View style={{ flex: 1, paddingHorizontal: 28, justifyContent: "center", alignItems: "center" }}>
          <View
            style={{
              width: 88, height: 88, borderRadius: 44, backgroundColor: tokens.card,
              borderWidth: 1, borderColor: tokens.border, alignItems: "center", justifyContent: "center", marginBottom: 24,
            }}
          >
            <Ionicons name="person-outline" size={38} color={tokens.primary} />
          </View>
          <Text style={[typography.screenTitle, { color: tokens.primaryDark, textAlign: "center" }]}>
            No account on this phone
          </Text>
          <Text style={[typography.body, { color: tokens.textSecondary, textAlign: "center", marginTop: 10 }]}>
            Sign in with your phone number to bring your CHiUBA account here.
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            activeOpacity={0.85}
            onPress={() => navigation.reset({ index: 0, routes: [{ name: "GetStarted" }] })}
            style={{
              marginTop: 28, width: "100%", paddingVertical: 17, borderRadius: radius.full,
              backgroundColor: tokens.primary, alignItems: "center", ...glowShadow(tokens.primary),
            }}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>Sign in or sign up</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" onPress={() => navigation.navigate("LoginHelp")} style={{ marginTop: 20 }}>
            <Text style={[typography.label, { color: tokens.primary }]}>Need help?</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Top bar: brand + Help */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 12 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <ChiubaLogoMark size={26} variant="gradient" />
              <Text style={[typography.cardTitle, { color: tokens.primaryDark, letterSpacing: -0.3 }]}>CHiUBA</Text>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Help with logging in"
              hitSlop={{ top: 10, bottom: 10, left: 12, right: 12 }}
              onPress={() => navigation.navigate("LoginHelp")}
            >
              <Text style={[typography.cardTitle, { color: tokens.primary }]}>Help</Text>
            </TouchableOpacity>
          </View>

          {/* Whose account is this */}
          <View style={{ alignItems: "center", marginTop: 44 }}>
            <View
              style={{
                width: 112, height: 112, borderRadius: 56, backgroundColor: tokens.card,
                borderWidth: 1, borderColor: tokens.border, alignItems: "center", justifyContent: "center",
              }}
            >
              {name ? (
                <UserAvatar name={name} size={84} />
              ) : (
                <View
                  style={{
                    width: 84, height: 84, borderRadius: 42, backgroundColor: tokens.primary,
                    alignItems: "center", justifyContent: "center",
                  }}
                >
                  <Ionicons name="person" size={40} color={tokens.onPrimary} />
                </View>
              )}
            </View>
            <Text
              accessibilityRole="header"
              style={[typography.screenTitle, { fontSize: 22, color: tokens.primaryDark, marginTop: 18, textAlign: "center" }]}
              numberOfLines={1}
            >
              {firstName ? `Welcome back, ${firstName}` : "Welcome back"}
            </Text>
            {name && maskedPhone ? (
              <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 4 }]}>
                {name} ({maskedPhone})
              </Text>
            ) : maskedPhone ? (
              <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 4 }]}>{maskedPhone}</Text>
            ) : null}
          </View>

          {autoPrompting ? (
            <View style={{ alignItems: "center", marginTop: 48 }} accessibilityLiveRegion="polite">
              <ActivityIndicator color={tokens.primary} />
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 12 }]}>Unlocking…</Text>
            </View>
          ) : (
          <>
          {/* PIN entry — a real numeric input styled as a CHiUBA card */}
          <View style={{ marginTop: 40 }}>
            <TouchableOpacity
              activeOpacity={1}
              disabled={locked}
              onPress={() => inputRef.current?.focus()}
              accessibilityLabel={`Enter your ${PIN_LENGTH}-digit PIN`}
              style={{
                backgroundColor: locked ? tokens.surface : tokens.card,
                borderWidth: 1.5,
                borderColor: error ? tokens.error : pin.length > 0 ? tokens.primary : tokens.border,
                borderRadius: radius.lg,
                paddingVertical: 22,
                alignItems: "center",
                opacity: locked ? 0.6 : 1,
              }}
            >
              {pin.length === 0 && !locked ? (
                <Text style={[typography.cardTitle, { color: tokens.textSecondary, fontWeight: "500" }]}>
                  Enter {PIN_LENGTH}-digit PIN
                </Text>
              ) : (
                <View style={{ flexDirection: "row", gap: 18, height: 21, alignItems: "center" }}>
                  {Array.from({ length: PIN_LENGTH }).map((_, i) => (
                    <View
                      key={i}
                      style={{
                        width: 14, height: 14, borderRadius: 7,
                        backgroundColor: i < pin.length ? tokens.primaryDark : "transparent",
                        borderWidth: 2, borderColor: i < pin.length ? tokens.primaryDark : tokens.disabled,
                      }}
                    />
                  ))}
                </View>
              )}
              <TextInput
                ref={inputRef}
                value={pin}
                onChangeText={(text) => {
                  setError("");
                  setPin(text.replace(/\D/g, "").slice(0, PIN_LENGTH));
                }}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={PIN_LENGTH}
                editable={!locked && !verifying}
                returnKeyType="done"
                onSubmitEditing={handleLogin}
                textContentType="oneTimeCode"
                autoComplete="off"
                importantForAutofill="no"
                caretHidden
                accessibilityLabel="PIN"
                style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: 0.02 }}
              />
            </TouchableOpacity>

            {/* State line: locked / wrong PIN / reassurance */}
            <View style={{ minHeight: 44, marginTop: 10 }}>
              {locked ? (
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                  <Ionicons name="lock-closed" size={16} color={tokens.error} style={{ marginTop: 2 }} />
                  <Text style={[typography.secondaryBody, { color: tokens.error, flex: 1 }]} accessibilityLiveRegion="polite">
                    Too many wrong PINs. Try again in {formatCountdown((lockedUntil ?? 0) - now)}, or reset your PIN.
                  </Text>
                </View>
              ) : error ? (
                <Text style={[typography.secondaryBody, { color: tokens.error }]} accessibilityLiveRegion="polite">
                  {error}
                </Text>
              ) : null}
            </View>

            <View style={{ alignItems: "flex-end", marginTop: 4 }}>
              <TouchableOpacity accessibilityRole="button" hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} onPress={startPinReset}>
                <Text style={[typography.label, { color: tokens.primary }]}>Forgot PIN?</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Log in */}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSubmit, busy: verifying }}
            activeOpacity={0.85}
            disabled={!canSubmit}
            onPress={handleLogin}
            style={{
              marginTop: 28,
              paddingVertical: 18,
              borderRadius: radius.full,
              alignItems: "center",
              backgroundColor: canSubmit || verifying ? tokens.primary : tokens.disabled,
              ...(canSubmit ? glowShadow(tokens.primary) : {}),
            }}
          >
            {verifying ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text style={[typography.button, { color: canSubmit ? tokens.onPrimary : tokens.textSecondary }]}>Log in</Text>
            )}
          </TouchableOpacity>

          {/* Secondary actions */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", marginTop: 22, gap: 16 }}>
            <TouchableOpacity accessibilityRole="button" hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }} onPress={switchAccount}>
              <Text style={[typography.label, { color: tokens.primary }]}>Switch account</Text>
            </TouchableOpacity>
            {showBiometricLink && biometric ? (
              <>
                <View style={{ width: 1, height: 16, backgroundColor: tokens.border }} />
                <TouchableOpacity
                  accessibilityRole="button"
                  hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                  onPress={triggerBiometric}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                >
                  <Ionicons name={biometric.kind === "face" ? "scan-outline" : "finger-print-outline"} size={18} color={tokens.primary} />
                  <Text style={[typography.label, { color: tokens.primary }]}>Login with {biometricLabel(biometric.kind)}</Text>
                </TouchableOpacity>
              </>
            ) : null}
          </View>

          </>
          )}

          {/* Trust footer */}
          <View style={{ flex: 1, justifyContent: "flex-end", alignItems: "center", paddingTop: 32, paddingBottom: 20 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Ionicons name="shield-checkmark" size={15} color={tokens.primary} />
              <Text style={[typography.smallLabel, { color: tokens.textSecondary }]}>
                Your PIN stays on this phone. CHiUBA works with CBN-licensed partners.
              </Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
