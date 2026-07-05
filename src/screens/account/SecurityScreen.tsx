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
          <Ionicons name={icon} size={20} color={iconColor || "#0B5D2A"} />
        </View>
      )}
      <View className="flex-1">
        <Text
          className="text-[16px] font-bold"
          style={{ color: "#1F2937" }}
        >
          {title}
        </Text>
        <Text
          className="text-[13px] mt-0.5"
          style={{ color: "#6B7280" }}
        >
          {subtitle}
        </Text>
      </View>
      {type === "navigate" && (
        <Ionicons name="chevron-forward" size={20} color="#C0C0C0" />
      )}
      {type === "toggle" && (
        <Switch
          value={value}
          onValueChange={onToggle}
          trackColor={{ false: "#E5E7EB", true: "#07B33B" }}
          thumbColor="#FFFFFF"
        />
      )}
    </TouchableOpacity>
  );
}

export function SecurityScreen({
  navigation,
}: RootStackScreenProps<"Security">) {
  const [biometric, setBiometric] = useState(true);
  const [smsVerification, setSmsVerification] = useState(true);
  const [emailVerification, setEmailVerification] = useState(true);

  return (
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <Text
          className="text-xl font-bold ml-4"
          style={{ color: "#0B5D2A" }}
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
          />
          <SecurityItem
            title="Change Password"
            subtitle="Password for login"
            type="navigate"
            onPress={() => navigation.navigate("ChangePassword")}
          />
          <SecurityItem
            title="Biometric Login"
            subtitle="Use fingerprint/Face ID"
            type="toggle"
            value={biometric}
            onToggle={setBiometric}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: "#D4F0DD" }}
        />

        <View className="px-5">
          <Text
            className="text-[17px] font-bold mt-3 mb-1"
            style={{ color: "#0B5D2A" }}
          >
            Two-Factor Authentication
          </Text>
          <SecurityItem
            title="SMS Verification"
            subtitle=""
            type="toggle"
            value={smsVerification}
            onToggle={setSmsVerification}
          />
          <SecurityItem
            title="Email Verification"
            subtitle=""
            type="toggle"
            value={emailVerification}
            onToggle={setEmailVerification}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: "#D4F0DD" }}
        />

        <View className="px-5">
          <TouchableOpacity
            className="rounded-2xl p-4 mt-2"
            activeOpacity={0.7}
            style={{ backgroundColor: "#F9FAFB" }}
          >
            <View className="flex-row items-center">
              <View className="flex-1">
                <Text
                  className="text-[16px] font-bold"
                  style={{ color: "#1F2937" }}
                >
                  Devices
                </Text>
                <Text
                  className="text-[13px] mt-0.5"
                  style={{ color: "#6B7280" }}
                >
                  Manage logged-in devices
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#C0C0C0" />
            </View>
          </TouchableOpacity>
        </View>

        <View
          className="mx-5 my-4"
          style={{ height: 1, backgroundColor: "#D4F0DD" }}
        />

        <View className="px-5">
          <TouchableOpacity
            className="flex-row items-center py-3"
            activeOpacity={0.7}
          >
            <Ionicons
              name="warning"
              size={28}
              color="#EF4444"
              style={{ marginRight: 12 }}
            />
            <View className="flex-1">
              <Text
                className="text-[16px] font-bold"
                style={{ color: "#1F2937" }}
              >
                Freeze Account
              </Text>
              <Text
                className="text-[13px] mt-0.5"
                style={{ color: "#6B7280" }}
              >
                Temporarily disable transactions
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#C0C0C0" />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
