import { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Switch,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { isBiometricLoginEnabled, setBiometricLoginEnabled } from "../../lib/session";
import { useProfile } from "../../hooks/useProfile";
import { changeTransactionPin, resetTransactionPin, enableBiometricApproval, disableBiometricApproval } from "../../lib/transactionAuth";
import { biometricApprovalSupported } from "../../lib/biometricSigner";

type SecurityItemProps = {
  icon?: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  iconBg?: string;
  title: string;
  subtitle: string;
  type: "navigate" | "toggle";
  value?: boolean;
  onToggle?: (val: boolean) => void;
  onPress?: () => void;
  tokens: ThemeTokens;
};

function SecurityItem({
  icon,
  iconColor,
  iconBg,
  title,
  subtitle,
  type,
  value,
  onToggle,
  onPress,
  tokens,
}: SecurityItemProps) {
  return (
    <TouchableOpacity
      className="flex-row items-center py-4"
      activeOpacity={type === "toggle" ? 1 : 0.7}
      onPress={type === "navigate" ? onPress : undefined}
    >
      {icon && (
        <View
          className="h-10 w-10 rounded-full items-center justify-center mr-3"
          style={{ backgroundColor: iconBg || "transparent" }}
        >
          <Ionicons name={icon} size={20} color={iconColor || tokens.primaryDark} />
        </View>
      )}
      <View className="flex-1">
        <Text
          style={[typography.cardTitle, { color: tokens.textPrimary }]}
        >
          {title}
        </Text>
        <Text
          style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}
        >
          {subtitle}
        </Text>
      </View>
      {type === "navigate" && (
        <Ionicons name="chevron-forward" size={20} color={tokens.textSecondary} />
      )}
      {type === "toggle" && (
        <Switch
          value={value}
          onValueChange={onToggle}
          trackColor={{ false: tokens.disabled, true: tokens.primary }}
          thumbColor="#FFFFFF"
        />
      )}
    </TouchableOpacity>
  );
}

export function SecurityScreen({
  navigation,
}: RootStackScreenProps<"Security">) {
  const { tokens } = useTheme();
  const { profile } = useProfile();
  const [biometric, setBiometric] = useState(true);
  const [approvalSupported, setApprovalSupported] = useState(false);          // Face ID / fingerprint approval of payments: shown only on a build that has a verified signing key module
  const [approvalOn, setApprovalOn] = useState(false);
  useEffect(() => { biometricApprovalSupported().then(setApprovalSupported); }, []);

  useEffect(() => {
    isBiometricLoginEnabled().then(setBiometric);
  }, []);

  async function handleApprovalToggle(value: boolean) {
    if (value) { const ok = await enableBiometricApproval(); setApprovalOn(ok); } else { await disableBiometricApproval(); setApprovalOn(false); }
  }

  async function handleBiometricToggle(value: boolean) {
    setBiometric(value);
    await setBiometricLoginEnabled(value);
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text
          style={[typography.screenTitle, { color: tokens.primaryDark, marginLeft: 16 }]}
        >
          Security
        </Text>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        <View className="px-5">
          <SecurityItem
            title="Change Login PIN"
            subtitle="The 6-digit PIN that opens your account"
            type="navigate"
            onPress={() => navigation.navigate("ChangePin")}
            tokens={tokens}
          />
          <SecurityItem
            title="Change Transaction PIN"
            subtitle="The 4-digit PIN that approves payments"
            type="navigate"
            onPress={() => { void changeTransactionPin(); }}
            tokens={tokens}
          />
          <SecurityItem
            title="Forgot Transaction PIN"
            subtitle="Set a new one after confirming your Login PIN"
            type="navigate"
            onPress={() => { void resetTransactionPin(); }}
            tokens={tokens}
          />
          {approvalSupported && (
            <SecurityItem
              title="Approve payments with Face ID / fingerprint"
              subtitle="Your Transaction PIN is always the fallback"
              type="toggle"
              value={approvalOn}
              onToggle={handleApprovalToggle}
              tokens={tokens}
            />
          )}
          <SecurityItem
            title="Biometric Login"
            subtitle="Use fingerprint/Face ID instead of your PIN"
            type="toggle"
            value={biometric}
            onToggle={handleBiometricToggle}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        {/* Real verification status (from the same identity data
            PersonalProfileScreen reads), not toggleable — this app has no
            per-login SMS/email 2FA flow to switch on or off. */}
        <View className="px-5">
          <Text
            style={[typography.sectionTitle, { color: tokens.primaryDark, marginTop: 12, marginBottom: 4 }]}
          >
            Verification Status
          </Text>
          <View className="flex-row items-center py-4">
            <View className="flex-1">
              <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>Phone Number</Text>
            </View>
            <View
              className="rounded-full px-3 py-1"
              style={{ backgroundColor: profile?.phoneVerified ? tokens.card : `${tokens.error}1A` }}
            >
              <Text style={[typography.smallLabel, { color: profile?.phoneVerified ? tokens.primary : tokens.error }]}>
                {profile?.phoneVerified ? "Verified" : "Not Verified"}
              </Text>
            </View>
          </View>
          <View className="flex-row items-center py-4">
            <View className="flex-1">
              <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>Email Address</Text>
            </View>
            <View
              className="rounded-full px-3 py-1"
              style={{ backgroundColor: profile?.emailVerified ? tokens.card : `${tokens.error}1A` }}
            >
              <Text style={[typography.smallLabel, { color: profile?.emailVerified ? tokens.primary : tokens.error }]}>
                {profile?.emailVerified ? "Verified" : "Not Verified"}
              </Text>
            </View>
          </View>
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        {/* Genuinely not built yet — no device/session listing or remote
            revocation exists on the backend (see CLAUDE.md's Security
            Architecture entry). Shown, not hidden, but honestly disabled
            rather than navigating to a screen with nothing real to show. */}
        <View className="px-5">
          <TouchableOpacity
            className="rounded-2xl p-4 mt-2"
            activeOpacity={0.7}
            disabled
            style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border, opacity: 0.6 }}
          >
            <View className="flex-row items-center">
              <View className="flex-1">
                <Text
                  style={[typography.cardTitle, { color: tokens.textPrimary }]}
                >
                  Devices
                </Text>
                <Text
                  style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}
                >
                  Coming soon — device management isn't available yet
                </Text>
              </View>
            </View>
          </TouchableOpacity>
        </View>

        <View
          className="mx-5 my-4"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        {/* Freezing is a real backend capability, but admin-only today (no
            self-service endpoint) — routes to the real Contact Support flow
            instead of pretending to freeze the account directly. */}
        <View className="px-5">
          <TouchableOpacity
            className="flex-row items-center py-3"
            activeOpacity={0.7}
            onPress={() =>
              navigation.navigate("ContactSupport", { topic: "Freeze my account" })
            }
          >
            <Ionicons
              name="warning"
              size={28}
              color={tokens.error}
              style={{ marginRight: 12 }}
            />
            <View className="flex-1">
              <Text
                style={[typography.cardTitle, { color: tokens.textPrimary }]}
              >
                Freeze Account
              </Text>
              <Text
                style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}
              >
                Contact support to temporarily disable transactions
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={tokens.textSecondary} />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
