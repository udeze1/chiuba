import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, ActivityIndicator, type TextInputInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { proveAccountPin } from "../../lib/pinApi";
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
export function EnterPinScreen({ navigation }: RootStackScreenProps<"EnterPin">) {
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
  useEffect(() => { fetchOnboardingStatus().then(r => { if (r.status?.pinLength) setServerLength(r.status.pinLength); }).catch(() => undefined); }, []);

  useEffect(() => { const t = setTimeout(() => inputRef.current?.focus(), 300); return () => clearTimeout(t); }, []);

  async function submit(value: string) {
    if (busy || value.length !== PIN_LENGTH) return;
    setBusy(true); setError("");
    try {
      // This phone's own copy only counts as "trusted" if it exists and accepts the PIN: then an account that has no server PIN yet may be given one from it (one-time migration).
      const localVerified = (await hasLocalPin()) && (await verifyLocalPin(value));
      await ensureDeviceBound();                         // the server checks the PIN only from the account's bound phone
      const out = await proveAccountPin(value, localVerified);
      if (out.kind === "verified") {
        await savePinHash(value);                        // this phone now holds the current PIN (replaces an out-of-date copy)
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
