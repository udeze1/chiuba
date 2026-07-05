import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

type TopicCardProps = {
  icon: keyof typeof Ionicons.glyphMap;
  iconBg: string;
  iconColor: string;
  title: string;
  subtitle: string;
  onPress: () => void;
};

function TopicCard({ icon, iconBg, iconColor, title, subtitle, onPress }: TopicCardProps) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      className="flex-row items-center px-4 py-4 mb-3 rounded-2xl"
      style={{ backgroundColor: "#fff", borderWidth: 1, borderColor: "#D4F0DD" }}
    >
      <View
        className="w-11 h-11 rounded-xl items-center justify-center mr-4"
        style={{ backgroundColor: iconBg }}
      >
        <Ionicons name={icon} size={22} color={iconColor} />
      </View>
      <View className="flex-1">
        <Text className="text-[15px] font-bold" style={{ color: "#1F2937" }}>
          {title}
        </Text>
        <Text className="text-[13px] mt-0.5" style={{ color: "#6B7280" }}>
          {subtitle}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
    </TouchableOpacity>
  );
}

export function HelpSupportScreen({ navigation }: RootStackScreenProps<"HelpSupport">) {
  return (
    <SafeAreaView className="flex-1 bg-white">
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {/* Header */}
        <View className="flex-row items-start justify-between px-5 pt-4 pb-2">
          <View className="flex-1">
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              activeOpacity={0.7}
              hitSlop={8}
              className="mb-4"
            >
              <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
            </TouchableOpacity>
            <Text className="text-[28px] font-bold" style={{ color: "#0B5D2A" }}>
              Help & Support
            </Text>
            <Text className="text-[15px] mt-1" style={{ color: "#6B7280" }}>
              We're here to help you
            </Text>
          </View>
          <View
            className="w-14 h-14 rounded-full items-center justify-center mt-8"
            style={{ backgroundColor: "#EAF9EF" }}
          >
            <Ionicons name="headset-outline" size={28} color="#07B33B" />
          </View>
        </View>

        {/* Quick Help Search */}
        <View className="px-5 mt-4">
          <Text className="text-[11px] font-bold tracking-widest mb-3" style={{ color: "#6B7280" }}>
            QUICK HELP
          </Text>
          <View
            className="flex-row items-center px-4 py-3.5 rounded-2xl"
            style={{ backgroundColor: "#F9FAFB", borderWidth: 1, borderColor: "#D4F0DD" }}
          >
            <Ionicons name="search-outline" size={18} color="#9CA3AF" />
            <TextInput
              placeholder="Search for help"
              placeholderTextColor="#9CA3AF"
              className="flex-1 ml-3 text-[15px]"
              style={{ color: "#1F2937" }}
            />
          </View>
        </View>

        {/* Popular Topics */}
        <View className="px-5 mt-6">
          <Text className="text-[11px] font-bold tracking-widest mb-3" style={{ color: "#6B7280" }}>
            POPULAR TOPICS
          </Text>

          <TopicCard
            icon="card-outline"
            iconBg="#EDE9FE"
            iconColor="#7C3AED"
            title="Transactions & Payments"
            subtitle="Failed payments, transfers, refunds"
            onPress={() => navigation.navigate("ContactSupport", { topic: "Transactions & Payments" })}
          />
          <TopicCard
            icon="person-outline"
            iconBg="#EAF9EF"
            iconColor="#07B33B"
            title="Account & Profile"
            subtitle="Verify account, update profile, login"
            onPress={() => navigation.navigate("ContactSupport", { topic: "Account & Profile" })}
          />
          <TopicCard
            icon="wallet-outline"
            iconBg="#FFF7ED"
            iconColor="#EA580C"
            title="Wallet & Balance"
            subtitle="Top up, balance issues, limits"
            onPress={() => navigation.navigate("ContactSupport", { topic: "Wallet & Balance" })}
          />
          <TopicCard
            icon="people-outline"
            iconBg="#EDE9FE"
            iconColor="#7C3AED"
            title="Savings & Groups"
            subtitle="Group savings, contributions, payouts"
            onPress={() => navigation.navigate("ContactSupport", { topic: "Savings & Groups" })}
          />
          <TopicCard
            icon="shield-checkmark-outline"
            iconBg="#EFF6FF"
            iconColor="#2563EB"
            title="KYC & Verification"
            subtitle="Verification, documents, approvals"
            onPress={() => navigation.navigate("ContactSupport", { topic: "KYC & Verification" })}
          />
        </View>

        {/* Can't find what you need */}
        <View
          className="mx-5 mt-6 p-5 rounded-2xl"
          style={{ backgroundColor: "#EAF9EF" }}
        >
          <View className="flex-row items-start justify-between">
            <View className="flex-1 mr-3">
              <Text className="text-[17px] font-bold" style={{ color: "#0B5D2A" }}>
                Can't find what you need?
              </Text>
              <Text className="text-[14px] mt-1" style={{ color: "#1F2937" }}>
                Chat with our support agent
              </Text>
              <Text className="text-[14px] font-bold mt-0.5" style={{ color: "#07B33B" }}>
                Available 24/7
              </Text>
            </View>
            <View
              className="w-12 h-12 rounded-full items-center justify-center"
              style={{ backgroundColor: "#C3F0D2" }}
            >
              <Ionicons name="chatbubble-outline" size={22} color="#07B33B" />
            </View>
          </View>
          <TouchableOpacity
            activeOpacity={0.8}
            className="flex-row items-center justify-center mt-4 py-4 rounded-2xl"
            style={{ backgroundColor: "#07B33B" }}
          >
            <Ionicons name="chatbubble-outline" size={18} color="#fff" />
            <Text className="text-[16px] font-bold text-white ml-2">Start Live Chat</Text>
          </TouchableOpacity>
        </View>

        {/* Get Support */}
        <View className="px-5 mt-6">
          <Text className="text-[11px] font-bold tracking-widest mb-3" style={{ color: "#6B7280" }}>
            GET SUPPORT
          </Text>
          <View className="flex-row gap-3">
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => navigation.navigate("ContactSupport", {})}
              className="flex-1 p-5 rounded-2xl"
              style={{ backgroundColor: "#fff", borderWidth: 1, borderColor: "#D4F0DD" }}
            >
              <View
                className="w-10 h-10 rounded-xl items-center justify-center mb-3"
                style={{ backgroundColor: "#EAF9EF" }}
              >
                <Ionicons name="add" size={22} color="#07B33B" />
              </View>
              <Text className="text-[15px] font-bold" style={{ color: "#1F2937" }}>
                Create Ticket
              </Text>
              <Text className="text-[13px] mt-0.5" style={{ color: "#6B7280" }}>
                Submit a complaint
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => navigation.navigate("MyTickets")}
              className="flex-1 p-5 rounded-2xl"
              style={{ backgroundColor: "#fff", borderWidth: 1, borderColor: "#D4F0DD" }}
            >
              <View
                className="w-10 h-10 rounded-xl items-center justify-center mb-3"
                style={{ backgroundColor: "#EDE9FE" }}
              >
                <Ionicons name="albums-outline" size={22} color="#7C3AED" />
              </View>
              <Text className="text-[15px] font-bold" style={{ color: "#1F2937" }}>
                My Tickets
              </Text>
              <Text className="text-[13px] mt-0.5" style={{ color: "#6B7280" }}>
                View your tickets
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Other Options */}
        <View className="px-5 mt-6">
          <Text className="text-[11px] font-bold tracking-widest mb-3" style={{ color: "#6B7280" }}>
            OTHER OPTIONS
          </Text>

          <TouchableOpacity
            activeOpacity={0.7}
            className="flex-row items-center px-4 py-4 mb-3 rounded-2xl"
            style={{ backgroundColor: "#fff", borderWidth: 1, borderColor: "#D4F0DD" }}
          >
            <View
              className="w-11 h-11 rounded-xl items-center justify-center mr-4"
              style={{ backgroundColor: "#EFF6FF" }}
            >
              <Ionicons name="call-outline" size={22} color="#2563EB" />
            </View>
            <View className="flex-1">
              <Text className="text-[15px] font-bold" style={{ color: "#1F2937" }}>
                Call Us
              </Text>
              <Text className="text-[13px] mt-0.5" style={{ color: "#6B7280" }}>
                +234 901 234 5678
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.7}
            className="flex-row items-center px-4 py-4 rounded-2xl"
            style={{ backgroundColor: "#fff", borderWidth: 1, borderColor: "#D4F0DD" }}
          >
            <View
              className="w-11 h-11 rounded-xl items-center justify-center mr-4"
              style={{ backgroundColor: "#FFF7ED" }}
            >
              <Ionicons name="help-circle-outline" size={22} color="#EA580C" />
            </View>
            <View className="flex-1">
              <Text className="text-[15px] font-bold" style={{ color: "#1F2937" }}>
                FAQs
              </Text>
              <Text className="text-[13px] mt-0.5" style={{ color: "#6B7280" }}>
                Find answers to common questions
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
