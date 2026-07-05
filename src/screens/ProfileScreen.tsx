import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";

const PROFILE = {
  name: "Chiuba Okafor",
  initials: "CO",
  phone: "08012345678",
  accountNumber: "8012345678",
  memberSince: "Feb 2026",
};

const MY_GROUPS = [
  {
    id: "1",
    emoji: "📍",
    name: "Ogbete Market Traders",
    type: "Rotational",
    progress: "Week 3 of 10",
    nextAmount: "₦5,000",
    nextDate: "Feb 22",
    debitAmount: "-₦5,000",
  },
  {
    id: "2",
    emoji: "🎯",
    name: "Rent Savers - Enugu",
    type: "Goal",
    progress: "52% to ₦200k",
    nextAmount: "₦8,000",
    nextDate: "Feb 22",
    debitAmount: "-₦8,000",
  },
];

const ICON_COLOR = "#0B5D2A";

type SettingsItemProps = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  onPress?: () => void;
};

function SettingsItem({ icon, title, subtitle, onPress }: SettingsItemProps) {
  return (
    <TouchableOpacity
      className="flex-row items-center py-4"
      activeOpacity={0.7}
      onPress={onPress}
    >
      <Ionicons
        name={icon}
        size={26}
        color={ICON_COLOR}
        style={{ width: 36 }}
      />
      <View className="flex-1 ml-3">
        <Text className="text-[16px] font-bold text-[#1F2937]">{title}</Text>
        {subtitle && (
          <Text className="text-[13px] text-[#6B7280] mt-0.5">{subtitle}</Text>
        )}
      </View>
      <Ionicons name="chevron-forward" size={20} color="#C0C0C0" />
    </TouchableOpacity>
  );
}

export function ProfileScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  return (
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-row items-center justify-between px-5 pt-2 pb-3">
        <TouchableOpacity activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <Text
          className="text-xl font-bold"
          style={{ color: "#0B5D2A" }}
        >
          Profile
        </Text>
        <TouchableOpacity
          activeOpacity={0.7}
          hitSlop={8}
          onPress={() => navigation.navigate("EditProfile")}
        >
          <Text
            className="text-base font-bold"
            style={{ color: "#0B5D2A" }}
          >
            Edit
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        <View className="items-center pt-6 pb-2">
          <View className="relative mb-5">
            <View
              className="h-28 w-28 rounded-full items-center justify-center"
              style={{
                backgroundColor: "#F3F4F6",
                borderWidth: 4,
                borderColor: "#D1D5DB",
              }}
            >
              <Text
                className="text-3xl font-bold"
                style={{ color: "#0B5D2A" }}
              >
                {PROFILE.initials}
              </Text>
            </View>
            <TouchableOpacity
              className="absolute bottom-0 right-0 h-10 w-10 rounded-full items-center justify-center"
              activeOpacity={0.7}
              style={{
                backgroundColor: "#0B5D2A",
                borderWidth: 3,
                borderColor: "#FFFFFF",
              }}
            >
              <Ionicons name="camera" size={18} color="white" />
            </TouchableOpacity>
          </View>

          <Text className="text-2xl font-bold text-[#1F2937] mb-1">
            {PROFILE.name}
          </Text>
          <Text className="text-base text-[#6B7280] mb-1">{PROFILE.phone}</Text>
          <View className="flex-row items-center mb-1">
            <Text className="text-base text-[#1F2937] font-medium">
              {PROFILE.accountNumber}
            </Text>
            <TouchableOpacity className="ml-2" activeOpacity={0.7} hitSlop={8}>
              <Ionicons name="copy-outline" size={18} color="#9CA3AF" />
            </TouchableOpacity>
          </View>
          <Text className="text-sm text-[#6B7280]">
            Member since {PROFILE.memberSince}
          </Text>
        </View>

        <View className="mx-5 mt-4 mb-5">
          <View style={{ height: 1, backgroundColor: "#D4F0DD" }} />
        </View>

        <View className="px-5">
          <View className="flex-row items-center mb-4">
            <Text className="text-xl font-bold text-[#1F2937]">My Groups</Text>
            <View
              className="ml-2.5 rounded-full items-center justify-center"
              style={{
                backgroundColor: "#D4F0DD",
                width: 26,
                height: 26,
              }}
            >
              <Text
                className="text-sm font-bold"
                style={{ color: "#0B5D2A" }}
              >
                {MY_GROUPS.length}
              </Text>
            </View>
          </View>

          {MY_GROUPS.map((group) => (
            <TouchableOpacity
              key={group.id}
              className="mb-3 rounded-2xl p-4"
              activeOpacity={0.7}
              style={{ borderWidth: 1, borderColor: "#D4F0DD" }}
            >
              <View className="flex-row">
                <View className="flex-1">
                  <View className="flex-row items-center mb-1.5">
                    <Text className="text-[15px] mr-1.5">{group.emoji}</Text>
                    <Text className="text-[16px] font-bold text-[#1F2937]">
                      {group.name}
                    </Text>
                  </View>
                  <Text className="text-[13px] text-[#6B7280] mb-0.5">
                    {group.type} • {group.progress}
                  </Text>
                  <Text className="text-[13px] text-[#6B7280]">
                    Next: {group.nextAmount} on {group.nextDate}
                  </Text>
                </View>
                <View className="flex-row items-center ml-3">
                  <Text
                    className="text-[15px] font-bold mr-1"
                    style={{ color: "#DC2626" }}
                  >
                    {group.debitAmount}
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color="#C0C0C0" />
                </View>
              </View>
            </TouchableOpacity>
          ))}
        </View>

        <View className="mx-5 my-5">
          <View style={{ height: 1, backgroundColor: "#D4F0DD" }} />
        </View>

        <View className="px-5">
          <Text className="text-xl font-bold text-[#1F2937] mb-2">
            Account & Settings
          </Text>
          <SettingsItem
            icon="person-circle-outline"
            title="Personal Information"
            subtitle="Name, phone, BVN"
            onPress={() => navigation.navigate("PersonalProfile")}
          />
          <SettingsItem
            icon="shield-outline"
            title="Security"
            subtitle="PIN, password, biometrics"
            onPress={() => navigation.navigate("Security")}
          />
          <SettingsItem
            icon="receipt-outline"
            title="Transaction History"
            subtitle="View all transactions"
          />
          <SettingsItem
            icon="business-outline"
            title="Linked Accounts"
            subtitle="Manage bank accounts"
            onPress={() => navigation.navigate("LinkedAccounts")}
          />
          <SettingsItem
            icon="notifications-outline"
            title="Notifications"
            subtitle="Push, email, SMS settings"
            onPress={() => navigation.navigate("Notifications")}
          />
          <SettingsItem
            icon="settings-outline"
            title="Preferences"
            subtitle="Language, currency"
          />
        </View>

        <View className="mx-5 my-5">
          <View style={{ height: 1, backgroundColor: "#D4F0DD" }} />
        </View>

        <View className="px-5">
          <Text className="text-xl font-bold text-[#1F2937] mb-2">
            Support & Legal
          </Text>
          <SettingsItem
            icon="help-circle-outline"
            title="Help & Support"
            subtitle="FAQ, live chat, tickets"
            onPress={() => navigation.navigate("HelpSupport")}
          />
          <SettingsItem
            icon="document-text-outline"
            title="Terms & Conditions"
          />
          <SettingsItem
            icon="lock-closed-outline"
            title="Privacy Policy"
          />
        </View>

        <View className="mx-5 mt-6 mb-4">
          <TouchableOpacity
            className="rounded-2xl py-4 items-center"
            activeOpacity={0.7}
            style={{ backgroundColor: "#FEF2F2" }}
          >
            <Text className="text-base font-bold" style={{ color: "#EF4444" }}>
              Log Out
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
