import { useState, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { usePinLength } from "../../lib/pinPolicy";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { useProfile } from "../../hooks/useProfile";
import { verifyPin, updateStoredPhone, saveSession } from "../../lib/session";
import { buildDeviceProof, ensureDeviceBound } from "../../lib/deviceKey";
import { proveAccountPin } from "../../lib/pinApi";
import { parsePhone, phoneProblem, toCanonicalPhone } from "../../lib/phoneCanonical";

const CODE_LENGTH = 6;

// Changing the number takes four checks, in this order (the server enforces every one; this screen only walks the customer through them):
//   1. a code sent to the CURRENT number (proves they still hold it; there is no way around this if the old number is lost: that needs the separate identity-recovery process),
//   2. the account PIN (proven to the server),
//   3. the NEW number, which gets its own code,
//   4. that code. Only then is the number changed, in one step. The old number is told about it, and for 24 hours the phone behaves like a new device for outgoing transfers.

export function ChangePhoneScreen({
  navigation,
}: RootStackScreenProps<"ChangePhone">) {
  const { tokens } = useTheme();
  const PIN_LENGTH = usePinLength();                  // 6 for a 6-digit Login PIN, 4 for a PIN made before the change
  const { profile, loading: profileLoading } = useProfile();
  const [step, setStep] = useState<"phone" | "old" | "pin" | "code">("phone");
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [newPhone, setNewPhone] = useState("");
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [shake, setShake] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const currentPhone = profile?.phone ?? null;
  // One shared contract for every phone field (lib/phoneCanonical): 0803..., 803..., 234803... and +234803... are the same number; nothing is cut short.
  const parsed = parsePhone(newPhone);
  const canonicalNew = parsed.ok ? parsed.e164 : null;
  const isSameAsCurrent = !!canonicalNew && !!currentPhone && canonicalNew === toCanonicalPhone(currentPhone);
  const isValid = !!canonicalNew && !isSameAsCurrent;
  const typedDigits = newPhone.replace(/\D/g, "").length;
  const problem = !parsed.ok && (parsed.reason !== "wrong_length" || typedDigits >= 10) ? phoneProblem(parsed) : null;

  function formatPhone(text: string) {
    setNewPhone(text.replace(/[^0-9+\s\-.()]/g, ""));
  }

  const handlePinKey = useCallback(
    (digit: string) => {
      if (submitting || pin.length >= PIN_LENGTH) return;
      setPinError("");
      const next = pin + digit;
      setPin(next);
      if (next.length === PIN_LENGTH) {
        setTimeout(() => submitChange(next), 100);
      }
    },
    [pin, submitting, newPhone, canonicalNew]
  );

  const handlePinDelete = useCallback(() => {
    if (submitting) return;
    setPin((prev) => prev.slice(0, -1));
  }, [submitting]);

  const fail = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

  // step 1: send a code to the CURRENT number
  async function startConfirmCurrent() {
    if (!currentPhone || submitting) return;
    setStep("old"); setCode(""); setCodeError(""); setSubmitting(true);
    try {
      await apiRequest("/auth/request-otp", { method: "POST", auth: false, body: { phone: toCanonicalPhone(currentPhone) } });
    } catch (err) {
      setCodeError(fail(err, "We couldn't send the code. Check your connection and try again."));
    } finally {
      setSubmitting(false);
    }
  }

  // step 1 (continued): check that code. This starts a fresh sign-in on this phone, which is what the server requires for a sensitive change.
  async function confirmCurrent(entered: string) {
    if (!currentPhone) return;
    setSubmitting(true); setCodeError("");
    try {
      const canonical = toCanonicalPhone(currentPhone);
      const device = await buildDeviceProof(`otp:${canonical}`);
      const data = await apiRequest<{ userId: string; token: string; refreshToken: string }>("/auth/verify-otp", { method: "POST", auth: false, body: { phone: canonical, otp: entered, device } });
      await saveSession({ accessToken: data.token, refreshToken: data.refreshToken, userId: data.userId, phone: currentPhone });
      await ensureDeviceBound();
      setPin(""); setPinError(""); setStep("pin");
    } catch (err) {
      setCodeError(fail(err, "Couldn't check your code. Check your connection and try again."));
      setCode("");
    } finally {
      setSubmitting(false);
    }
  }

  // steps 2 and 3: prove the PIN to the server, then ask for the code to the NEW number
  async function submitChange(enteredPin: string) {
    setSubmitting(true);
    try {
      const isCorrect = await verifyPin(enteredPin);
      if (!isCorrect) {
        setShake(true);
        setPinError("Wrong PIN. Try again.");
        setTimeout(() => {
          setPin("");
          setShake(false);
        }, 600);
        return;
      }
      if (!canonicalNew) throw new Error("Enter a valid Nigerian phone number.");
      const proof = await proveAccountPin(enteredPin, true);
      if (proof.kind !== "verified") { setPinError(proof.message); setPin(""); return; }
      const rq = await apiRequest<{ requestId: string }>("/auth/phone-change/request", { method: "POST", body: { newPhone: canonicalNew } });
      setRequestId(rq.requestId); setCode(""); setCodeError(""); setStep("code");
    } catch (err) {
      setPinError(fail(err, "Couldn't start the change. Check your connection and try again."));
      setPin("");
    } finally {
      setSubmitting(false);
    }
  }

  // step 4: the code sent to the NEW number completes the change
  async function confirmNew(entered: string) {
    if (!requestId || !canonicalNew) return;
    setSubmitting(true); setCodeError("");
    try {
      await apiRequest("/auth/phone-change/verify", { method: "POST", body: { requestId, otp: entered } });
      await updateStoredPhone(canonicalNew);
      Alert.alert("Phone Number Updated", "Your phone number has been changed. For your security, outgoing transfers to other banks are limited for the next 24 hours.", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      setCodeError(fail(err, "Couldn't check your code. Check your connection and try again."));
      setCode("");
    } finally {
      setSubmitting(false);
    }
  }

  if (step === "old" || step === "code") {
    const isOld = step === "old";
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 }}>
          <TouchableOpacity onPress={() => (submitting ? null : setStep("phone"))} style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }} hitSlop={8} activeOpacity={0.7} disabled={submitting}>
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>
        <View style={{ paddingHorizontal: 24, paddingTop: 16 }}>
          <Text style={[typography.display, { color: tokens.textPrimary }]}>{isOld ? "Confirm your current number" : "Confirm your new number"}</Text>
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>
            {isOld
              ? `We've sent a code to ${currentPhone ?? "your current number"}. If you can't receive it, you can't change your number here: please contact Chiuba support.`
              : `If ${canonicalNew ?? "that number"} can be used, we've sent a code to it. It can take a minute.`}
          </Text>
          <View style={{ marginTop: 28, backgroundColor: tokens.card, borderWidth: 1.5, borderColor: codeError ? tokens.error : code.length > 0 ? tokens.primary : tokens.border, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8 }}>
            <TextInput
              value={code}
              onChangeText={(t) => { setCodeError(""); const v = t.replace(/\D/g, "").slice(0, CODE_LENGTH); setCode(v); if (v.length === CODE_LENGTH) void (isOld ? confirmCurrent(v) : confirmNew(v)); }}
              keyboardType="number-pad"
              maxLength={CODE_LENGTH}
              editable={!submitting}
              autoFocus
              placeholder="6-digit code"
              placeholderTextColor={tokens.textSecondary}
              style={[typography.display, { color: tokens.textPrimary, letterSpacing: 8, textAlign: "center", paddingVertical: 14 }]}
              accessibilityLabel="Enter the 6-digit code"
            />
          </View>
          {submitting ? <ActivityIndicator style={{ marginTop: 20 }} color={tokens.primary} /> : null}
          {codeError ? <Text accessibilityLiveRegion="polite" style={[typography.secondaryBody, { color: tokens.error, marginTop: 14, textAlign: "center" }]}>{codeError}</Text> : null}
          {isOld && !submitting ? (
            <TouchableOpacity accessibilityRole="button" onPress={() => void startConfirmCurrent()} style={{ marginTop: 22, alignSelf: "center" }}>
              <Text style={[typography.label, { color: tokens.primary }]}>Send the code again</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </SafeAreaView>
    );
  }

  if (step === "pin") {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 }}>
          <TouchableOpacity
            onPress={() => (submitting ? null : setStep("phone"))}
            style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
            hitSlop={8}
            activeOpacity={0.7}
            disabled={submitting}
          >
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        <View style={{ flex: 1, justifyContent: "space-between" }}>
          <View style={{ alignItems: "center", paddingTop: 24, paddingHorizontal: 24 }}>
            <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary, marginBottom: 8, textAlign: "center" }]}>
              Enter your PIN to confirm
            </Text>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 32, textAlign: "center" }]}>
              This confirms it's really you before changing your phone number to {canonicalNew ?? newPhone}.
            </Text>

            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 24, transform: [{ translateX: shake ? 6 : 0 }] }}>
              {Array.from({ length: PIN_LENGTH }, (_, i) => i).map((i) => (
                <View
                  key={i}
                  style={{
                    marginHorizontal: 12,
                    height: 18,
                    width: 18,
                    borderRadius: 9,
                    backgroundColor: i < pin.length ? tokens.primary : "transparent",
                    borderWidth: 2,
                    borderColor: i < pin.length ? tokens.primary : tokens.disabled,
                  }}
                />
              ))}
            </View>

            {submitting ? (
              <ActivityIndicator color={tokens.primary} />
            ) : pinError ? (
              <Text style={[typography.label, { color: tokens.error, textAlign: "center" }]}>{pinError}</Text>
            ) : null}
          </View>

          <View style={{ paddingHorizontal: 40, paddingBottom: 40 }}>
            {[
              ["1", "2", "3"],
              ["4", "5", "6"],
              ["7", "8", "9"],
              ["", "0", "del"],
            ].map((row, rowIndex) => (
              <View key={rowIndex} style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 16 }}>
                {row.map((key, keyIndex) => {
                  if (key === "") return <View key={keyIndex} style={{ height: 64, width: 80 }} />;
                  if (key === "del") {
                    return (
                      <TouchableOpacity
                        key={keyIndex}
                        onPress={handlePinDelete}
                        activeOpacity={0.7}
                        style={{ height: 64, width: 80, alignItems: "center", justifyContent: "center" }}
                        disabled={submitting}
                      >
                        <Ionicons name="backspace-outline" size={28} color={tokens.textPrimary} />
                      </TouchableOpacity>
                    );
                  }
                  return (
                    <TouchableOpacity
                      key={keyIndex}
                      onPress={() => handlePinKey(key)}
                      activeOpacity={0.7}
                      style={{ height: 64, width: 80, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: tokens.surface }}
                      disabled={submitting}
                    >
                      <Text style={[typography.screenTitle, { fontSize: 24, color: tokens.textPrimary }]}>{key}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: tokens.surface,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          hitSlop={8}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { color: tokens.primaryDark, fontSize: 18 }]}>
          Change Phone Number
        </Text>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          style={{ flex: 1 }}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Current phone card */}
          <View
            style={{
              backgroundColor: tokens.surface,
              borderRadius: 18,
              padding: 18,
              marginBottom: 20,
              shadowColor: "#000",
              shadowOpacity: 0.05,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 6 }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: tokens.card,
                  alignItems: "center",
                  justifyContent: "center",
                  marginRight: 12,
                }}
              >
                <Ionicons name="call-outline" size={17} color={tokens.primary} />
              </View>
              <Text style={[typography.label, { color: tokens.textSecondary }]}>
                Current Number
              </Text>
            </View>
            {profileLoading ? (
              <ActivityIndicator color={tokens.primary} style={{ marginLeft: 48, alignSelf: "flex-start" }} />
            ) : (
              <Text
                style={[
                  typography.display,
                  { fontSize: 20, lineHeight: 25, color: tokens.textPrimary, marginLeft: 48 },
                ]}
              >
                {currentPhone ?? "Not set"}
              </Text>
            )}
          </View>

          {/* New phone input */}
          <View
            style={{
              backgroundColor: tokens.surface,
              borderRadius: 18,
              padding: 18,
              marginBottom: 16,
              shadowColor: "#000",
              shadowOpacity: 0.05,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }}
          >
            <Text
              style={[
                typography.label,
                {
                  color: tokens.primaryDark,
                  letterSpacing: 0.3,
                  textTransform: "uppercase",
                  marginBottom: 12,
                },
              ]}
            >
              New Phone Number
            </Text>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: tokens.card,
                borderRadius: 14,
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderWidth: 1.5,
                borderColor: newPhone.length > 0 ? tokens.primary : tokens.border,
              }}
            >
              <TextInput
                style={[
                  typography.cardTitle,
                  { flex: 1, fontSize: 18, color: tokens.textPrimary, padding: 0 },
                ]}
                placeholder="0801 234 5678"
                placeholderTextColor={tokens.textSecondary}
                keyboardType="phone-pad"
                value={newPhone}
                onChangeText={formatPhone}
                maxLength={22}
                autoCorrect={false}
              />
            </View>
            {problem && (
              <Text style={[typography.caption, { color: tokens.error, marginTop: 6 }]}>
                {problem}
              </Text>
            )}
            {isSameAsCurrent && (
              <Text style={[typography.caption, { color: tokens.warning, marginTop: 6 }]}>
                This is already your current number
              </Text>
            )}
          </View>

          {/* Info notice */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              backgroundColor: tokens.card,
              borderRadius: 14,
              padding: 14,
              marginBottom: 28,
              borderWidth: 1,
              borderColor: tokens.border,
            }}
          >
            <Ionicons name="information-circle-outline" size={18} color={tokens.primary} style={{ marginTop: 1 }} />
            <Text
              style={[
                typography.secondaryBody,
                { flex: 1, color: tokens.primaryDark, marginLeft: 10 },
              ]}
            >
              To protect your account we'll send a code to your current number, ask for your PIN, then send a code to the new number.
            </Text>
          </View>

          {/* Continue button */}
          <TouchableOpacity
            onPress={() => void startConfirmCurrent()}
            disabled={!isValid || !currentPhone}
            activeOpacity={0.8}
            style={{
              backgroundColor: isValid ? tokens.primary : tokens.disabled,
              borderRadius: 18,
              paddingVertical: 18,
              alignItems: "center",
              shadowColor: tokens.primary,
              shadowOpacity: isValid ? 0.4 : 0,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
              elevation: isValid ? 6 : 0,
            }}
          >
            <Text
              style={[typography.button, { color: isValid ? tokens.onPrimary : tokens.textSecondary }]}
            >
              Continue
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
