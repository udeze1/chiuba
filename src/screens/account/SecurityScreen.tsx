import { useState } from "react";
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
  const [biometric, setBiometric] = useState(true);
  const [smsVerification, setSmsVerification] = useState(true);
  const [emailVerification, setEmailVerification] = useState(true);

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
            title="Change PIN"
            subtitle="4-digit PIN for transactions"
            type="navigate"
            onPress={() => navigation.navigate("ChangePin")}
            tokens={tokens}
          />
          <SecurityItem
            title="Change Password"
            subtitle="Password for login"
            type="navigate"
            onPress={() => navigation.navigate("ChangePassword")}
            tokens={tokens}
          />
          <SecurityItem
            title="Biometric Login"
            subtitle="Use fingerprint/Face ID"
            type="toggle"
            value={biometric}
            onToggle={setBiometric}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        <View className="px-5">
          <Text
            style={[typography.sectionTitle, { color: tokens.primaryDark, marginTop: 12, marginBottom: 4 }]}
          >
            Two-Factor Authentication
          </Text>
          <SecurityItem
            title="SMS Verification"
            subtitle=""
            type="toggle"
            value={smsVerification}
            onToggle={setSmsVerification}
            tokens={tokens}
          />
          <SecurityItem
            title="Email Verification"
            subtitle=""
            type="toggle"
            value={emailVerification}
            onToggle={setEmailVerification}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        <View className="px-5">
          <TouchableOpacity
            className="rounded-2xl p-4 mt-2"
            activeOpacity={0.7}
            style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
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
                  Manage logged-in devices
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={tokens.textSecondary} />
            </View>
          </TouchableOpacity>
        </View>

        <View
          className="mx-5 my-4"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        <View className="px-5">
          <TouchableOpacity
            className="flex-row items-center py-3"
            activeOpacity={0.7}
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
                Temporarily disable transactions
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={tokens.textSecondary} />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
