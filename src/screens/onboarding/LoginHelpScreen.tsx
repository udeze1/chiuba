import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, Linking, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { getBiometricStatus, biometricLabel, biometricNoun, type BiometricStatus } from "../../lib/biometric";
import { SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY } from "../../lib/supportContact";
import { useLoginActions } from "./useLoginActions";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { radius } from "../../theme/spacing";

type IssueKey = "pin" | "number" | "lostNumber" | "newPhone" | "switch";

// Logged-out Help: works with no session at all (no API calls — everything the
// signed-in Help & Support screens need a token for, like tickets, is not
// reachable from here). Each row expands in place with plain guidance and, where
// CHiUBA genuinely has a flow for it, the action to start that flow.
export function LoginHelpScreen({ navigation }: RootStackScreenProps<"LoginHelp">) {
  const { tokens } = useTheme();
  const { startPinReset, switchAccount } = useLoginActions(navigation);
  const [open, setOpen] = useState<IssueKey | "biometric" | null>(null);
  const [biometric, setBiometric] = useState<BiometricStatus | null>(null);

  useEffect(() => {
    getBiometricStatus().then(setBiometric);
  }, []);

  function callSupport() {
    Linking.openURL(`tel:${SUPPORT_PHONE}`).catch(() =>
      Alert.alert("Couldn't open the phone app", `You can reach CHiUBA support on ${SUPPORT_PHONE_DISPLAY}.`),
    );
  }

  function startBiometricNow() {
    // Login sits directly beneath this screen; pop back to it and ask it to start.
    navigation.popTo("Login", { biometricRequest: Date.now() });
  }

  const biometricKind = biometric?.kind ?? "fingerprint";
  const biometricName = biometricLabel(biometricKind);
  const biometricCopy: Record<BiometricStatus["state"], string> = {
    ready: `${biometricName} is ready on this phone. Tap below and look at your phone (or touch the sensor) to log in without typing your PIN.`,
    disabled: `${biometricName} login is switched off. You can turn it back on from Profile → Security after you log in with your PIN.`,
    no_hardware: "This phone doesn't have Face ID or a fingerprint sensor, so you'll use your PIN.",
    not_enrolled: `No ${biometricNoun(biometricKind)} is set up on this phone yet. Add one in your phone's Settings, then come back — until then, use your PIN.`,
  };

  const issues: {
    key: IssueKey;
    icon: keyof typeof Ionicons.glyphMap;
    title: string;
    body: string;
    action?: { label: string; onPress: () => void };
  }[] = [
    {
      key: "pin",
      icon: "keypad-outline",
      title: "I forgot my PIN",
      body: "No problem. We'll send a verification code to your registered phone number, then you'll choose a new PIN. Your money and group savings are not affected.",
      action: { label: "Reset my PIN", onPress: startPinReset },
    },
    {
      key: "number",
      icon: "call-outline",
      title: "My phone number isn't recognised",
      body: "Use the exact number you signed up with — 11 digits starting with 0, like 0803 123 4567. If it still isn't recognised, you may have signed up with a different number, or not signed up yet.",
      action: { label: "Try a different number", onPress: switchAccount },
    },
    {
      key: "lostNumber",
      icon: "help-circle-outline",
      title: "I can't remember my login number",
      body: "Your login number is the phone number you verified when you joined CHiUBA. If you're not sure which one it was, or you no longer have that SIM, our team can help you confirm it.",
      action: { label: "I no longer have my number", onPress: () => navigation.navigate("LostNumber") },
    },
    {
      key: "newPhone",
      icon: "phone-portrait-outline",
      title: "I have a new phone",
      body: "Sign in with your phone number and a verification code. That makes the new phone your CHiUBA phone and signs the old one out. For your safety, a new phone can send up to ₦20,000 outside CHiUBA in its first 24 hours — moves between CHiUBA accounts and group savings aren't limited.",
    },
    {
      key: "switch",
      icon: "swap-horizontal-outline",
      title: "Switch to another account",
      body: "This signs you out of the account on this phone so you can sign in with a different phone number.",
      action: { label: "Switch account", onPress: switchAccount },
    },
  ];

  function Row({
    id,
    icon,
    title,
    body,
    action,
    last,
  }: {
    id: IssueKey | "biometric";
    icon: keyof typeof Ionicons.glyphMap;
    title: string;
    body: string;
    action?: { label: string; onPress: () => void };
    last?: boolean;
  }) {
    const expanded = open === id;
    return (
      <View style={{ borderBottomWidth: last ? 0 : 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          activeOpacity={0.7}
          onPress={() => setOpen(expanded ? null : id)}
          style={{ flexDirection: "row", alignItems: "center", paddingVertical: 16 }}
        >
          <View
            style={{
              width: 40, height: 40, borderRadius: 12, backgroundColor: tokens.card,
              borderWidth: 1, borderColor: tokens.border, alignItems: "center", justifyContent: "center", marginRight: 14,
            }}
          >
            <Ionicons name={icon} size={20} color={tokens.primaryDark} />
          </View>
          <Text style={[typography.cardTitle, { flex: 1, color: tokens.textPrimary, fontWeight: "500" }]}>{title}</Text>
          <Ionicons name={expanded ? "chevron-up" : "chevron-forward"} size={18} color={tokens.textSecondary} />
        </TouchableOpacity>
        {expanded ? (
          <View style={{ paddingBottom: 18, paddingLeft: 54 }}>
            <Text style={[typography.body, { color: tokens.textSecondary }]}>{body}</Text>
            {action ? (
              <TouchableOpacity
                accessibilityRole="button"
                activeOpacity={0.85}
                onPress={action.onPress}
                style={{
                  alignSelf: "flex-start", marginTop: 14, paddingVertical: 11, paddingHorizontal: 20,
                  borderRadius: radius.full, backgroundColor: tokens.primary,
                }}
              >
                <Text style={[typography.label, { color: tokens.onPrimary }]}>{action.label}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  const cardStyle = {
    backgroundColor: tokens.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: tokens.border,
    paddingHorizontal: 18,
    paddingTop: 18,
    marginBottom: 20,
  } as const;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back to login"
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, justifyContent: "center" }}
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: "center", marginTop: 8, marginBottom: 24 }}>
          <View
            style={{
              width: 76, height: 76, borderRadius: 38, backgroundColor: tokens.card,
              borderWidth: 1, borderColor: tokens.border, alignItems: "center", justifyContent: "center",
            }}
          >
            <Ionicons name="help" size={38} color={tokens.primary} />
          </View>
          <Text accessibilityRole="header" style={[typography.screenTitle, { fontSize: 22, color: tokens.primaryDark, marginTop: 14 }]}>
            Login help
          </Text>
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 4, textAlign: "center" }]}>
            Pick what's happening and we'll get you back in.
          </Text>
        </View>

        <View style={cardStyle}>
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 4 }]}>Login issues</Text>
          {issues.map((issue, i) => (
            <Row
              key={issue.key}
              id={issue.key}
              icon={issue.icon}
              title={issue.title}
              body={issue.body}
              action={issue.action}
              last={i === issues.length - 1}
            />
          ))}
        </View>

        <View style={cardStyle}>
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 4 }]}>Log in another way</Text>
          <Row
            id="biometric"
            icon={biometricKind === "face" ? "scan-outline" : "finger-print-outline"}
            title={`Login with ${biometricName}`}
            body={biometric ? biometricCopy[biometric.state] : "Checking what this phone supports…"}
            action={biometric?.state === "ready" ? { label: `Use ${biometricName} now`, onPress: startBiometricNow } : undefined}
            last
          />
        </View>

        <TouchableOpacity accessibilityRole="button" activeOpacity={0.7} onPress={callSupport} style={{ alignItems: "center", paddingVertical: 12 }}>
          <Text style={[typography.cardTitle, { color: tokens.primary }]}>Still have a problem? Call support</Text>
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 3 }]}>{SUPPORT_PHONE_DISPLAY}</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
