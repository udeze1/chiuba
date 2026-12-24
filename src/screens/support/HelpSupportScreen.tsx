import { useMemo, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Linking,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

import { SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY } from "../../lib/supportContact";

type Topic = {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconBg: string;
  iconColor: string;
  title: string;
  subtitle: string;
};

const TOPICS: Topic[] = [
  { key: "Transactions & Payments", icon: "card-outline", iconBg: "#EDE9FE", iconColor: "#7C3AED", title: "Transactions & Payments", subtitle: "Failed payments, transfers, refunds" },
  { key: "Account & Profile", icon: "person-outline", iconBg: "#EAF9EF", iconColor: "#07B33B", title: "Account & Profile", subtitle: "Verify account, update profile, login" },
  { key: "Wallet & Balance", icon: "wallet-outline", iconBg: "#FFF7ED", iconColor: "#EA580C", title: "Wallet & Balance", subtitle: "Top up, balance issues, limits" },
  { key: "Savings & Groups", icon: "people-outline", iconBg: "#EDE9FE", iconColor: "#7C3AED", title: "Savings & Groups", subtitle: "Group savings, contributions, payouts" },
  { key: "KYC & Verification", icon: "shield-checkmark-outline", iconBg: "#EFF6FF", iconColor: "#2563EB", title: "KYC & Verification", subtitle: "Verification, documents, approvals" },
];

type TopicCardProps = {
  icon: keyof typeof Ionicons.glyphMap;
  iconBg: string;
  iconColor: string;
  title: string;
  subtitle: string;
  onPress: () => void;
  tokens: ThemeTokens;
};

// TopicCard's iconBg/iconColor are a fixed category legend (each support
// topic gets its own recognizable color), not a theme accent — kept as-is
// per call site below; only the card chrome itself is tokenized.
function TopicCard({ icon, iconBg, iconColor, title, subtitle, onPress, tokens }: TopicCardProps) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      className="flex-row items-center px-4 py-4 mb-3 rounded-2xl"
      style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
    >
      <View
        className="w-11 h-11 rounded-xl items-center justify-center mr-4"
        style={{ backgroundColor: iconBg }}
      >
        <Ionicons name={icon} size={22} color={iconColor} />
      </View>
      <View className="flex-1">
        <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
          {title}
        </Text>
        <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
          {subtitle}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} />
    </TouchableOpacity>
  );
}

export function HelpSupportScreen({ navigation }: RootStackScreenProps<"HelpSupport">) {
  const { tokens } = useTheme();
  const [search, setSearch] = useState("");

  const filteredTopics = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return TOPICS;
    return TOPICS.filter(
      (t) => t.title.toLowerCase().includes(q) || t.subtitle.toLowerCase().includes(q)
    );
  }, [search]);

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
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
              <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
            </TouchableOpacity>
            <Text style={[typography.display, { fontSize: 28, lineHeight: 32, color: tokens.primaryDark }]}>
              Help & Support
            </Text>
            <Text style={[typography.body, { marginTop: 4, color: tokens.textSecondary }]}>
              We're here to help you
            </Text>
          </View>
          <View
            className="w-14 h-14 rounded-full items-center justify-center mt-8"
            style={{ backgroundColor: tokens.card }}
          >
            <Ionicons name="headset-outline" size={28} color={tokens.primary} />
          </View>
        </View>

        {/* Quick Help Search */}
        <View className="px-5 mt-4">
          <Text style={[typography.smallLabel, { marginBottom: 12, letterSpacing: 1.5, color: tokens.textSecondary }]}>
            QUICK HELP
          </Text>
          <View
            className="flex-row items-center px-4 py-3.5 rounded-2xl"
            style={{ backgroundColor: tokens.background, borderWidth: 1, borderColor: tokens.border }}
          >
            <Ionicons name="search-outline" size={18} color={tokens.textSecondary} />
            <TextInput
              placeholder="Search for help"
              placeholderTextColor={tokens.textSecondary}
              value={search}
              onChangeText={setSearch}
              className="flex-1 ml-3"
              style={[typography.body, { color: tokens.textPrimary }]}
            />
          </View>
        </View>

        {/* Popular Topics */}
        <View className="px-5 mt-6">
          <Text style={[typography.smallLabel, { marginBottom: 12, letterSpacing: 1.5, color: tokens.textSecondary }]}>
            POPULAR TOPICS
          </Text>

          {filteredTopics.length === 0 ? (
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, paddingVertical: 8 }]}>
              No topics match "{search}" — try Create Ticket below to describe it directly.
            </Text>
          ) : (
            filteredTopics.map((topic) => (
              <TopicCard
                key={topic.key}
                icon={topic.icon}
                iconBg={topic.iconBg}
                iconColor={topic.iconColor}
                title={topic.title}
                subtitle={topic.subtitle}
                onPress={() => navigation.navigate("ContactSupport", { topic: topic.key })}
                tokens={tokens}
              />
            ))
          )}
        </View>

        {/* Can't find what you need */}
        <View
          className="mx-5 mt-6 p-5 rounded-2xl"
          style={{ backgroundColor: tokens.card }}
        >
          <View className="flex-row items-start justify-between">
            <View className="flex-1 mr-3">
              <Text style={[typography.sectionTitle, { color: tokens.primaryDark }]}>
                Can't find what you need?
              </Text>
              <Text style={[typography.secondaryBody, { fontSize: 14, marginTop: 4, color: tokens.textPrimary }]}>
                Message our support team
              </Text>
              <Text style={[typography.cardTitle, { fontSize: 14, marginTop: 2, color: tokens.primary }]}>
                Typically responds within 2-24 hours
              </Text>
            </View>
            <View
              className="w-12 h-12 rounded-full items-center justify-center"
              style={{ backgroundColor: tokens.primaryLight }}
            >
              <Ionicons name="chatbubble-outline" size={22} color={tokens.primary} />
            </View>
          </View>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => navigation.navigate("ContactSupport", {})}
            className="flex-row items-center justify-center mt-4 py-4 rounded-full"
            style={{ backgroundColor: tokens.primary }}
          >
            <Ionicons name="chatbubble-outline" size={18} color={tokens.onPrimary} />
            <Text style={[typography.button, { marginLeft: 8, color: tokens.onPrimary }]}>Message Support</Text>
          </TouchableOpacity>
        </View>

        {/* Get Support */}
        <View className="px-5 mt-6">
          <Text style={[typography.smallLabel, { marginBottom: 12, letterSpacing: 1.5, color: tokens.textSecondary }]}>
            GET SUPPORT
          </Text>
          <View className="flex-row gap-3">
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => navigation.navigate("ContactSupport", {})}
              className="flex-1 p-5 rounded-2xl"
              style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
            >
              <View
                className="w-10 h-10 rounded-xl items-center justify-center mb-3"
                style={{ backgroundColor: tokens.card }}
              >
                <Ionicons name="add" size={22} color={tokens.primary} />
              </View>
              <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                Create Ticket
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                Submit a complaint
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => navigation.navigate("MyTickets")}
              className="flex-1 p-5 rounded-2xl"
              style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
            >
              <View
                className="w-10 h-10 rounded-xl items-center justify-center mb-3"
                style={{ backgroundColor: "#EDE9FE" }}
              >
                <Ionicons name="albums-outline" size={22} color="#7C3AED" />
              </View>
              <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                My Tickets
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                View your tickets
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Other Options */}
        <View className="px-5 mt-6">
          <Text style={[typography.smallLabel, { marginBottom: 12, letterSpacing: 1.5, color: tokens.textSecondary }]}>
            OTHER OPTIONS
          </Text>

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => Linking.openURL(`tel:${SUPPORT_PHONE}`)}
            className="flex-row items-center px-4 py-4 mb-3 rounded-2xl"
            style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
          >
            <View
              className="w-11 h-11 rounded-xl items-center justify-center mr-4"
              style={{ backgroundColor: "#EFF6FF" }}
            >
              <Ionicons name="call-outline" size={22} color="#2563EB" />
            </View>
            <View className="flex-1">
              <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                Call Us
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                {SUPPORT_PHONE_DISPLAY}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => navigation.navigate("Faq")}
            className="flex-row items-center px-4 py-4 rounded-2xl"
            style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
          >
            <View
              className="w-11 h-11 rounded-xl items-center justify-center mr-4"
              style={{ backgroundColor: "#FFF7ED" }}
            >
              <Ionicons name="help-circle-outline" size={22} color="#EA580C" />
            </View>
            <View className="flex-1">
              <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                FAQs
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                Find answers to common questions
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
