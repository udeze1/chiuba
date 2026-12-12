import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, ActivityIndicator, Alert, type TextInputInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { proveAccountPin, replaceDeviceWithPin } from "../../lib/pinApi";
import { replacementMessageFor, type ReplacementPath } from "../../lib/onboardingDecision";
import { pinChangedElsewhereMessage } from "../../lib/pinFlow";
import { savePinHash, verifyPin as verifyLocalPin, hasLocalPin, clearSession } from "../../lib/session";
import { ensureDeviceBound } from "../../lib/deviceKey";
import { useLoginActions } from "./useLoginActions";
import { usePinLength } from "../../lib/pinPolicy";
import { fetchOnboardingStatus } from "../../lib/onboardingStatus";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { radius } from "../../theme/spacing";


// Prove the account PIN to the server. Used when: the customer signs in on a NEW phone (number, code, then their existing PIN), signs in again with a code on this phone, the PIN was
// changed on another phone, or a payment was refused because the PIN had not been proven in this session. One account, one PIN: nobody is asked to invent a different PIN for a new phone.
// On success this phone also keeps its own copy of the PIN (for the quick unlock screen) and the customer goes into the app.
export function EnterPinScreen({ navigation, route }: RootStackScreenProps<"EnterPin">) {
  const { tokens } = useTheme();
  const { startPinReset } = useLoginActions(navigation);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const localLength = usePinLength();
  const [serverLength, setServerLength] = useState<number | null>(null);          // on a new phone only the server knows whether the Login PIN has 4 or 6 digits
  const PIN_LENGTH = serverLength ?? localLength;
  // G1 Option B (the server switch is off today, so this never activates): this phone holds a fresh phone code but is not the bound phone, so it proves the Login PIN to REPLACE the bound phone. The server decides; a
  // phone that cannot use the PIN path is told plainly that nothing has changed and is not offered a PIN box.
  const [replacementPath, setReplacementPath] = useState<ReplacementPath | null>(null);
  const [statusKnown, setStatusKnown] = useState(false);          // the server has answered at least once on this screen: until it has, a PIN is not taken (no answer is never "go ahead")
  useEffect(() => {
    fetchOnboardingStatus().then(r => {
      if (r.status) setStatusKnown(true);
      if (r.status?.pinLength) setServerLength(r.status.pinLength);
      if (r.status?.deviceReplacementPending) {
        const path = r.status.deviceReplacementPath ?? "pin"; setReplacementPath(path);
        const m = replacementMessageFor(path); if (m) { setError(m); setLocked(true); }
      }
    }).catch(() => undefined);
  }, []);

  useEffect(() => { const t = setTimeout(() => inputRef.current?.focus(), 300); return () => clearTimeout(t); }, []);

  async function submit(value: string) {
    if (busy || value.length !== PIN_LENGTH) return;
    setBusy(true); setError("");
    try {
      let path = replacementPath;
      if (!statusKnown && !path) {
        // The server's answer about this session has not been seen yet (it could not be reached when the screen opened): ask again now. No answer means a clear retry message, never an ordinary unlock.
        const again = await fetchOnboardingStatus();
        if (!again.status) { setPin(""); setError("We couldn't check your account just now. Please check your connection and try again."); return; }
        setStatusKnown(true);
        if (again.status.deviceReplacementPending) {
          path = again.status.deviceReplacementPath ?? "pin"; setReplacementPath(path);
          const m = replacementMessageFor(path); if (m) { setError(m); setLocked(true); return; }
        }
      }
      if (path) {
        if (path !== "pin") return;                      // nothing to prove: the message above is shown and the box is disabled
        const rep = await replaceDeviceWithPin(value);
        if (rep.kind === "verified") {
          await savePinHash(value);
          if ("newDeviceRestrictedUntil" in rep && rep.newDeviceRestrictedUntil) {
            Alert.alert("New device activated", "For your security, this phone can send up to ₦20,000 in total out of your wallet (to banks, other Chiuba accounts, airtime, data and bills) during its first 24 hours.");
          }
          navigation.reset({ index: 0, routes: [{ name: "MainTabs" }] });
          return;
        }
        setPin("");
        if (rep.kind === "locked") { setLocked(true); setError(rep.message); return; }
        if (rep.kind === "needs_reset") { await clearSession(); Alert.alert("Sign in again", rep.message); navigation.reset({ index: 0, routes: [{ name: "GetStarted" }] }); return; }
        setError(rep.message); inputRef.current?.focus();
        return;
      }
      // This phone's own copy only counts as "trusted" if it exists and accepts the PIN: then an account that has no server PIN yet may be given one from it (one-time migration).
      const localVerified = (await hasLocalPin()) && (await verifyLocalPin(value));
      const bound = await ensureDeviceBound();           // the server checks the PIN only from the account's bound phone
      if (bound === "verification_required") {           // another phone holds the account, or this is a late first binding: a phone code is needed
        await clearSession();
        Alert.alert("Verify this device", "For your security, sign in again with a verification code to use Chiuba on this phone.");
        navigation.reset({ index: 0, routes: [{ name: "GetStarted" }] });
        return;
      }
      const out = await proveAccountPin(value, localVerified);
      if (out.kind === "verified") {
        await savePinHash(value);                        // this phone now holds the current PIN (replaces an out-of-date copy)
        // the PIN was asked for in the middle of something: go back to that screen
        if (!out.upgradeRequired && route.params?.returnToPrevious && navigation.canGoBack()) { navigation.goBack(); return; }
        navigation.reset({ index: 0, routes: [{ name: out.upgradeRequired ? "UpgradePin" : "MainTabs" }] });
        return;
      }
      setPin("");
      if (out.kind === "locked") { setLocked(true); setError(out.message); return; }
      if (out.kind === "needs_reset") { setError(out.message); startPinReset(); return; }
      if (out.kind === "wrong") {
        setError(localVerified ? pinChangedElsewhereMessage : out.message);
        inputRef.current?.focus();
        return;
      }
      setError(out.message);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View className="flex-1 px-6 pt-10">
          <View className="flex-row items-center justify-between">
            <Text style={[typography.display, { color: tokens.textPrimary }]}>Enter your PIN</Text>
            <View className="h-11 w-11 rounded-xl items-center justify-center" style={{ backgroundColor: tokens.primary }}>
              <Ionicons name="lock-closed" size={22} color={tokens.onPrimary} />
            </View>
          </View>
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>
            {`Enter the ${PIN_LENGTH}-digit PIN you chose for your Chiuba account.`} It's the same PIN on every phone.
          </Text>

          <TouchableOpacity
            activeOpacity={1}
            disabled={locked || busy}
            onPress={() => inputRef.current?.focus()}
            accessibilityLabel={`Enter your ${PIN_LENGTH}-digit PIN`}
            style={{
              marginTop: 36, backgroundColor: locked ? tokens.surface : tokens.card, borderWidth: 1.5,
              borderColor: error ? tokens.error : pin.length > 0 ? tokens.primary : tokens.border, borderRadius: radius.lg, paddingVertical: 22, alignItems: "center", opacity: locked ? 0.6 : 1,
            }}
          >
            {pin.length === 0 && !locked ? (
              <Text style={[typography.cardTitle, { color: tokens.textSecondary, fontWeight: "500" }]}>Enter {PIN_LENGTH}-digit PIN</Text>
            ) : (
              <View style={{ flexDirection: "row", gap: 18, height: 21, alignItems: "center" }}>
                {Array.from({ length: PIN_LENGTH }).map((_, i) => (
                  <View key={i} style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: i < pin.length ? tokens.primaryDark : "transparent", borderWidth: 2, borderColor: i < pin.length ? tokens.primaryDark : tokens.disabled }} />
                ))}
              </View>
            )}
            <TextInput
              ref={inputRef}
              value={pin}
              onChangeText={(t) => { setError(""); const v = t.replace(/\D/g, "").slice(0, PIN_LENGTH); setPin(v); if (v.length === PIN_LENGTH) void submit(v); }}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={PIN_LENGTH}
              editable={!locked && !busy}
              style={{ position: "absolute", opacity: 0, width: 1, height: 1 }}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          </TouchableOpacity>

          {error ? <Text accessibilityLiveRegion="polite" style={[typography.secondaryBody, { color: tokens.error, marginTop: 14, textAlign: "center" }]}>{error}</Text> : null}
          {busy ? <ActivityIndicator style={{ marginTop: 20 }} color={tokens.primary} /> : null}

          <TouchableOpacity accessibilityRole="button" onPress={startPinReset} style={{ marginTop: 28, alignSelf: "center" }}>
            <Text style={[typography.label, { color: tokens.primary }]}>Forgot your PIN?</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={async () => { await clearSession(); navigation.reset({ index: 0, routes: [{ name: "GetStarted" }] }); }}
            style={{ marginTop: 16, alignSelf: "center" }}
          >
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>Use a different number</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
