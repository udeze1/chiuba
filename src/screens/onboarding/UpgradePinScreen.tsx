import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, ActivityIndicator, type TextInputInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { upgradeLoginPin } from "../../lib/pinApi";
import { savePinHash } from "../../lib/session";
import { LEGACY_LOGIN_PIN_LENGTH, LOGIN_PIN_LENGTH, weakPinMessage } from "../../lib/pinPolicy";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { radius } from "../../theme/spacing";

// Chiuba's Login PIN is now 6 digits. A customer who chose a 4-digit PIN earlier keeps using it until they upgrade; this screen lets them do it in a minute, with their current PIN as proof
// (nothing is converted or guessed: the server checks the old PIN, then stores the new 6-digit one). Skipping is allowed: the old PIN keeps working. It is a different thing from the
// Transaction PIN, which is created at the first payment.
type Step = "current" | "new" | "confirm";
export function UpgradePinScreen({ navigation }: RootStackScreenProps<"UpgradePin">) {
  const { tokens } = useTheme();
  const [step, setStep] = useState<Step>("current");
  const [current, setCurrent] = useState("");
  const [first, setFirst] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const length = step === "current" ? LEGACY_LOGIN_PIN_LENGTH : LOGIN_PIN_LENGTH;
  useEffect(() => { const t = setTimeout(() => inputRef.current?.focus(), 250); return () => clearTimeout(t); }, [step]);
  const goHome = () => navigation.reset({ index: 0, routes: [{ name: "MainTabs" }] });

  async function onChange(text: string) {
    setError("");
    const v = text.replace(/\D/g, "").slice(0, length); setValue(v);
    if (v.length !== length || busy) return;
    if (step === "current") { setCurrent(v); setValue(""); setStep("new"); return; }
    if (step === "new") {
      const weak = weakPinMessage(v);
      if (weak) { setError(weak); setValue(""); return; }
      setFirst(v); setValue(""); setStep("confirm"); return;
    }
    if (v !== first) { setError("The two PINs don't match. Let's try again."); setValue(""); setFirst(""); setStep("new"); return; }
    setBusy(true);
    const r = await upgradeLoginPin(current, v);
    if (r.ok) { await savePinHash(v); goHome(); return; }
    setBusy(false); setValue("");
    if (r.code === "PIN_INCORRECT") { setError("Your current PIN wasn't right. Please start again."); setCurrent(""); setStep("current"); return; }
    if (r.code === "PIN_ALREADY_SIX_DIGITS") { await savePinHash(v).catch(() => undefined); goHome(); return; }
    setError(r.message);
    if (r.code === "PIN_LOCKED") return;
    setStep("new");
  }

  const title = step === "current" ? "Enter your current PIN" : step === "new" ? "Choose your new 6-digit PIN" : "Enter your new PIN again";
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 32 }}>
          <View style={{ height: 52, width: 52, borderRadius: 16, backgroundColor: tokens.primary, alignItems: "center", justifyContent: "center" }}><Ionicons name="lock-closed" size={26} color={tokens.onPrimary} /></View>
          <Text style={[typography.display, { color: tokens.textPrimary, marginTop: 16 }]}>Make your login PIN stronger</Text>
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 10 }]}>Chiuba now uses a 6-digit Login PIN. It takes a minute, and your money and account stay exactly as they are.</Text>
          <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 26 }]}>{title}</Text>
          <TouchableOpacity activeOpacity={1} onPress={() => inputRef.current?.focus()} accessibilityLabel={title}
            style={{ marginTop: 14, backgroundColor: tokens.card, borderWidth: 1.5, borderColor: error ? tokens.error : value.length ? tokens.primary : tokens.border, borderRadius: radius.lg, paddingVertical: 22, alignItems: "center" }}>
            <View style={{ flexDirection: "row", gap: 16, height: 21, alignItems: "center" }}>
              {Array.from({ length }).map((_, i) => <View key={i} style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: i < value.length ? tokens.primaryDark : "transparent", borderWidth: 2, borderColor: i < value.length ? tokens.primaryDark : tokens.disabled }} />)}
            </View>
            <TextInput ref={inputRef} value={value} onChangeText={onChange} keyboardType="number-pad" secureTextEntry maxLength={length} editable={!busy} style={{ position: "absolute", opacity: 0, width: 1, height: 1 }} />
          </TouchableOpacity>
          {error ? <Text accessibilityLiveRegion="polite" style={[typography.secondaryBody, { color: tokens.error, marginTop: 14, textAlign: "center" }]}>{error}</Text> : null}
          {busy ? <ActivityIndicator style={{ marginTop: 20 }} color={tokens.primary} /> : null}
          <View style={{ flex: 1 }} />
          <TouchableOpacity onPress={goHome} disabled={busy} accessibilityRole="button" style={{ paddingVertical: 16, alignItems: "center", marginBottom: 12 }}><Text style={[typography.label, { color: tokens.textSecondary }]}>Remind me later</Text></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
