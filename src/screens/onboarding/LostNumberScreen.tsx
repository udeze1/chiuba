import { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, ActivityIndicator, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { buildDeviceProof } from "../../lib/deviceKey";
import { parsePhone, phoneProblem } from "../../lib/phoneCanonical";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

// For a customer who can no longer receive a code on their old number. It never signs anyone in and never touches money or the PIN: the customer asks for their number to be changed,
// the Chiuba team checks it is really them (two people), and then the customer finishes here and signs in with the new number and their existing PIN.
// Two jobs on one screen: "request" (send the details) and "check" (see how the request is going, and finish once it is approved).
type Step = "details" | "newNumber" | "sent";

export function LostNumberScreen({ navigation, route }: RootStackScreenProps<"LostNumber">) {
  const { tokens } = useTheme();
  const [mode, setMode] = useState<"request" | "check">(route.params?.mode ?? "request");
  const [step, setStep] = useState<Step>("details");
  const [oldPhone, setOldPhone] = useState("");
  const [idType, setIdType] = useState<"BVN" | "NIN">("BVN");
  const [idNumber, setIdNumber] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [state, setState] = useState<string | null>(null);
  const [phoneReference, setPhoneReference] = useState("");

  const oldParsed = parsePhone(oldPhone), newParsed = parsePhone(newPhone);
  const oldOk = oldParsed.ok, newOk = newParsed.ok && oldParsed.ok && newParsed.e164 !== oldParsed.e164;
  const idOk = /^\d{11}$/.test(idNumber);
  const fail = (e: unknown, fallback: string) => setError(e instanceof ApiError ? e.message : fallback);

  async function sendCode() {
    if (!newParsed.ok || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest("/auth/lost-number/request-code", { method: "POST", auth: false, body: { phone: newParsed.e164 } });
      setCodeSent(true); setNotice(`We have sent a code to ${newPhone.trim()}.`);
    } catch (e) { fail(e, "We couldn't send the code. Check your connection and try again."); } finally { setBusy(false); }
  }

  async function submit() {
    if (!oldParsed.ok || !newParsed.ok || busy) return;
    setBusy(true); setError("");
    try {
      const deviceProof = await buildDeviceProof(`lostnumber:${newParsed.e164}`);
      const sent = await apiRequest<{ phoneReference?: string }>("/auth/lost-number/submit", { method: "POST", auth: false, body: { deviceProof, oldPhone: oldParsed.e164, replacementPhone: newParsed.e164, otp: code, identityType: idType, identityNumber: idNumber } });
      setPhoneReference(sent.phoneReference ?? "");
      setStep("sent");
    } catch (e) { fail(e, "We couldn't send your request. Check your connection and try again."); } finally { setBusy(false); }
  }

  async function check() {
    if (!oldParsed.ok || !newParsed.ok || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await apiRequest<{ state: string; message: string }>("/auth/lost-number/status", { method: "POST", auth: false, body: { oldPhone: oldParsed.e164, replacementPhone: newParsed.e164, otp: code } });
      setState(r.state); setNotice(r.message);
    } catch (e) { fail(e, "We couldn't check just now. Try again in a moment."); } finally { setBusy(false); }
  }

  async function finish() {
    if (!oldParsed.ok || !newParsed.ok || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      // a fresh code is needed for this step, so the screen asks again if the last one was used
      const deviceProof = await buildDeviceProof(`lostnumber:${newParsed.e164}`);
      const r = await apiRequest<{ message: string }>("/auth/lost-number/complete", { method: "POST", auth: false, body: { deviceProof, oldPhone: oldParsed.e164, replacementPhone: newParsed.e164, otp: code } });
      setState("completed"); setNotice(r.message);
    } catch (e) { fail(e, "We couldn't finish just now. Nothing has been lost. Please try again in a few minutes."); } finally { setBusy(false); }
  }

  const Card = ({ children }: { children: React.ReactNode }) => (
    <View style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border, borderRadius: 20, padding: 16, marginTop: 14 }}>{children}</View>
  );
  const Label = ({ children }: { children: string }) => <Text style={[typography.label, { color: tokens.primaryDark, textTransform: "uppercase", letterSpacing: 0.3, marginBottom: 8 }]}>{children}</Text>;
  const Input = (p: { value: string; onChange: (v: string) => void; placeholder: string; keyboard?: "phone-pad" | "number-pad"; max?: number }) => (
    <TextInput value={p.value} onChangeText={v => { setError(""); p.onChange(v); }} placeholder={p.placeholder} placeholderTextColor={tokens.textSecondary} keyboardType={p.keyboard ?? "phone-pad"} maxLength={p.max ?? 22} autoCorrect={false}
      style={[typography.cardTitle, { color: tokens.textPrimary, paddingVertical: 10 }]} />
  );
  const Button = ({ label, onPress, enabled, secondary }: { label: string; onPress: () => void; enabled: boolean; secondary?: boolean }) => (
    <TouchableOpacity onPress={onPress} disabled={!enabled || busy} activeOpacity={0.85} accessibilityRole="button"
      style={{ marginTop: 18, borderRadius: 999, paddingVertical: 18, alignItems: "center", backgroundColor: secondary ? "transparent" : enabled ? tokens.primary : tokens.disabled, borderWidth: secondary ? 1.5 : 0, borderColor: tokens.primary }}>
      {busy ? <ActivityIndicator color={secondary ? tokens.primary : tokens.onPrimary} /> : <Text style={[typography.button, { color: secondary ? tokens.primary : enabled ? tokens.onPrimary : tokens.textSecondary }]}>{label}</Text>}
    </TouchableOpacity>
  );
  const Message = () => (
    <>
      {error ? <Text accessibilityLiveRegion="polite" style={[typography.secondaryBody, { color: tokens.error, marginTop: 14 }]}>{error}</Text> : null}
      {notice ? <Text accessibilityLiveRegion="polite" style={[typography.secondaryBody, { color: tokens.primaryDark, marginTop: 14 }]}>{notice}</Text> : null}
    </>
  );

  const title = mode === "check" ? "Check your request" : "I no longer have my number";
  const intro = mode === "check"
    ? "Enter the same details you used when you asked, and a new code, to see how your request is going."
    : "No problem. Tell us your old number and the BVN or NIN you registered with, and a new number we can reach you on. The Chiuba team will check it is really you before anything changes. Your money and group savings stay safe, and you keep your PIN.";

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={{ paddingHorizontal: 24, paddingTop: 16 }}>
          <TouchableOpacity onPress={() => (step === "newNumber" && mode === "request" ? setStep("details") : navigation.goBack())} style={{ height: 40, width: 40, alignItems: "center", justifyContent: "center" }} accessibilityLabel="Back">
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <Text accessibilityRole="header" style={[typography.display, { color: tokens.textPrimary, marginTop: 8 }]}>{title}</Text>

          {mode === "request" && step === "sent" ? (
            <>
              <Card>
                <Ionicons name="shield-checkmark" size={30} color={tokens.primary} />
                <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 10 }]}>Thank you. We have your request.</Text>
                <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 8 }]}>
                  If your details match an account, the Chiuba team will review your request. This can take a little time. Your account and money stay safe in the meantime, and nothing changes on your account until the review is finished.
                </Text>
                <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 8 }]}>While you wait you can't sign in with your old number. You can check how it is going at any time.</Text>
                {phoneReference ? <Text style={[typography.cardTitle, { color: tokens.primaryDark, marginTop: 12 }]}>This phone's reference: {phoneReference}</Text> : null}
                {phoneReference ? <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 4 }]}>Show this screen when we check your ID. Finish your request on this same phone.</Text> : null}
              </Card>
              <Button label="Check my request" enabled onPress={() => { setMode("check"); setStep("details"); setCode(""); setCodeSent(false); setNotice(""); }} />
              <Button label="Back to start" enabled secondary onPress={() => navigation.reset({ index: 0, routes: [{ name: "Welcome" }] })} />
            </>
          ) : mode === "request" && step === "details" ? (
            <>
              <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>{intro}</Text>
              <Card><Label>Your old number</Label><Input value={oldPhone} onChange={setOldPhone} placeholder="0803 123 4567" /></Card>
              <Card>
                <Label>Your BVN or NIN</Label>
                <View style={{ flexDirection: "row", gap: 10, marginBottom: 6 }}>
                  {(["BVN", "NIN"] as const).map(t => (
                    <TouchableOpacity key={t} onPress={() => setIdType(t)} accessibilityRole="button" accessibilityState={{ selected: idType === t }}
                      style={{ flex: 1, borderRadius: 14, paddingVertical: 12, alignItems: "center", borderWidth: 1.5, borderColor: idType === t ? tokens.primary : tokens.border, backgroundColor: idType === t ? tokens.surface : "transparent" }}>
                      <Text style={[typography.cardTitle, { color: idType === t ? tokens.primaryDark : tokens.textSecondary }]}>{t}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Input value={idNumber} onChange={v => setIdNumber(v.replace(/\D/g, "").slice(0, 11))} placeholder={`11-digit ${idType}`} keyboard="number-pad" max={11} />
                <Text style={[typography.caption, { color: tokens.textSecondary }]}>We only use this to check it matches your account. We never show it to anyone.</Text>
              </Card>
              {oldPhone && !oldOk ? <Text style={[typography.secondaryBody, { color: "#B45309", marginTop: 12 }]}>{phoneProblem(oldParsed)}</Text> : null}
              <Button label="Continue" enabled={oldOk && idOk} onPress={() => setStep("newNumber")} />
              <Button label="I already sent a request" enabled secondary onPress={() => { setMode("check"); setStep("details"); }} />
            </>
          ) : (
            <>
              <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>{mode === "request" ? "Now the new number you can use. We send a code to it to make sure it is yours." : intro}</Text>
              {mode === "check" ? <Card><Label>Your old number</Label><Input value={oldPhone} onChange={setOldPhone} placeholder="0803 123 4567" /></Card> : null}
              <Card><Label>Your new number</Label><Input value={newPhone} onChange={v => { setNewPhone(v); setCodeSent(false); }} placeholder="0901 234 5678" /></Card>
              {newPhone && !newOk ? <Text style={[typography.secondaryBody, { color: "#B45309", marginTop: 12 }]}>{newParsed.ok ? "Your new number must be different from your old one." : phoneProblem(newParsed)}</Text> : null}
              <Button label={codeSent ? "Send the code again" : "Send me a code"} enabled={newOk} secondary={codeSent} onPress={sendCode} />
              {codeSent ? <Card><Label>The 6-digit code</Label><Input value={code} onChange={v => setCode(v.replace(/\D/g, "").slice(0, 6))} placeholder="000000" keyboard="number-pad" max={6} /></Card> : null}
              <Message />
              {mode === "request" ? (
                <Button label="Send my request" enabled={newOk && oldOk && idOk && code.length === 6} onPress={submit} />
              ) : state === "approved" ? (
                <Button label="Finish and use my new number" enabled={newOk && oldOk && code.length === 6} onPress={finish} />
              ) : state === "completed" ? (
                <Button label="Sign in with my new number" enabled onPress={() => navigation.reset({ index: 0, routes: [{ name: "GetStarted", params: { mode: "login" } }] })} />
              ) : (
                <Button label="Check my request" enabled={newOk && oldOk && code.length === 6} onPress={check} />
              )}
              {mode === "check" && state === "approved" ? <Button label="Check again" enabled={newOk && oldOk && code.length === 6} secondary onPress={check} /> : null}
            </>
          )}
          <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 24 }]}>Need help? Call Chiuba support from the Help screen.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
