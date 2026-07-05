import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

const TOPICS = [
  "Transactions & Payments",
  "Account & Profile",
  "Wallet & Balance",
  "Savings & Groups",
  "Cards & Withdrawals",
  "KYC & Verification",
];

const ISSUES: Record<string, string[]> = {
  "Transactions & Payments": [
    "Failed transaction",
    "Money not received",
    "Double debit",
    "Refund not received",
    "Other transaction issue",
  ],
  "Account & Profile": [
    "Can't login",
    "Account locked",
    "Profile update issue",
    "Verification pending",
    "Other account issue",
  ],
  "Wallet & Balance": [
    "Top-up not reflected",
    "Wrong balance",
    "Withdrawal failed",
    "Transfer limit issue",
    "Other wallet issue",
  ],
  "Savings & Groups": [
    "Contribution not recorded",
    "Payout not received",
    "Group not found",
    "Cannot join group",
    "Other group issue",
  ],
  "Cards & Withdrawals": [
    "Card declined",
    "ATM withdrawal failed",
    "Card not activated",
    "Lost or stolen card",
    "Other card issue",
  ],
  "KYC & Verification": [
    "Document rejected",
    "Verification pending",
    "Identity mismatch",
    "BVN not verified",
    "Other verification issue",
  ],
};

export function ContactSupportScreen({
  navigation,
  route,
}: RootStackScreenProps<"ContactSupport">) {
  const initialTopic = route.params?.topic ?? "Transactions & Payments";
  const [selectedTopic, setSelectedTopic] = useState(initialTopic);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState(ISSUES[initialTopic][0]);
  const [description, setDescription] = useState("");
  const [transactionId, setTransactionId] = useState("");

  const handleTopicSelect = (topic: string) => {
    setSelectedTopic(topic);
    setSelectedIssue(ISSUES[topic][0]);
    setDropdownOpen(false);
  };

  const handleSubmit = () => {
    if (!description.trim()) {
      Alert.alert("Required", "Please describe your issue before submitting.");
      return;
    }
    Alert.alert(
      "Ticket Submitted",
      "We typically respond within 2-24 hours. You can track your ticket in My Tickets.",
      [{ text: "OK", onPress: () => navigation.navigate("MyTickets") }]
    );
  };

  return (
    <SafeAreaView className="flex-1 bg-white">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 20}
      >
      {/* Header */}
      <View className="flex-row items-center px-5 pt-2 pb-4">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 60 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="px-5">
          {/* Title */}
          <Text className="text-[28px] font-bold" style={{ color: "#0B5D2A" }}>
            Contact Support
          </Text>
          <Text className="text-[15px] mt-1 mb-5" style={{ color: "#6B7280" }}>
            Tell us how we can help
          </Text>

          {/* Security Banner */}
          <View
            className="flex-row items-center px-4 py-4 rounded-2xl mb-6"
            style={{ backgroundColor: "#EAF9EF", borderWidth: 1, borderColor: "#D4F0DD" }}
          >
            <View
              className="w-10 h-10 rounded-xl items-center justify-center mr-3"
              style={{ backgroundColor: "#C3F0D2" }}
            >
              <Ionicons name="shield-checkmark-outline" size={20} color="#07B33B" />
            </View>
            <View className="flex-1">
              <Text className="text-[15px] font-bold" style={{ color: "#0B5D2A" }}>
                Your information is safe with us
              </Text>
              <Text className="text-[13px] mt-0.5" style={{ color: "#6B7280" }}>
                All tickets are encrypted and secure
              </Text>
            </View>
          </View>

          {/* Topic Dropdown */}
          <Text className="text-[16px] font-bold mb-3" style={{ color: "#1F2937" }}>
            What do you need help with?
          </Text>

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => setDropdownOpen(!dropdownOpen)}
            className="flex-row items-center justify-between px-4 py-4 rounded-2xl mb-1"
            style={{
              backgroundColor: "#fff",
              borderWidth: 1.5,
              borderColor: dropdownOpen ? "#07B33B" : "#D4F0DD",
            }}
          >
            <Text className="text-[15px]" style={{ color: "#1F2937" }}>
              {selectedTopic}
            </Text>
            <Ionicons
              name={dropdownOpen ? "chevron-up" : "chevron-down"}
              size={18}
              color="#6B7280"
            />
          </TouchableOpacity>

          {dropdownOpen && (
            <View
              className="rounded-2xl overflow-hidden mb-2"
              style={{ borderWidth: 1, borderColor: "#D4F0DD" }}
            >
              {TOPICS.map((topic, index) => (
                <TouchableOpacity
                  key={topic}
                  activeOpacity={0.7}
                  onPress={() => handleTopicSelect(topic)}
                  className="px-4 py-4"
                  style={{
                    borderBottomWidth: index < TOPICS.length - 1 ? 1 : 0,
                    borderBottomColor: "#F3F4F6",
                  }}
                >
                  <Text
                    className="text-[15px]"
                    style={{
                      color: topic === selectedTopic ? "#07B33B" : "#1F2937",
                      fontWeight: topic === selectedTopic ? "700" : "400",
                    }}
                  >
                    {topic}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Issue Radio List */}
          <Text className="text-[16px] font-bold mt-4 mb-3" style={{ color: "#1F2937" }}>
            Please select an issue
          </Text>

          {ISSUES[selectedTopic].map((issue) => {
            const isSelected = selectedIssue === issue;
            return (
              <TouchableOpacity
                key={issue}
                activeOpacity={0.7}
                onPress={() => setSelectedIssue(issue)}
                className="flex-row items-center px-4 py-4 mb-3 rounded-2xl"
                style={{
                  backgroundColor: isSelected ? "#EAF9EF" : "#fff",
                  borderWidth: 1.5,
                  borderColor: isSelected ? "#07B33B" : "#D4F0DD",
                }}
              >
                <View
                  className="w-5 h-5 rounded-full items-center justify-center mr-3"
                  style={{
                    borderWidth: 2,
                    borderColor: isSelected ? "#07B33B" : "#D1D5DB",
                  }}
                >
                  {isSelected && (
                    <View
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: "#07B33B" }}
                    />
                  )}
                </View>
                <Text
                  className="text-[15px]"
                  style={{
                    color: "#1F2937",
                    fontWeight: isSelected ? "600" : "400",
                  }}
                >
                  {issue}
                </Text>
              </TouchableOpacity>
            );
          })}

          {/* Describe Issue */}
          <Text className="text-[16px] font-bold mt-2 mb-3" style={{ color: "#1F2937" }}>
            Describe your issue
          </Text>
          <View
            className="rounded-2xl px-4 pt-4 pb-3"
            style={{ borderWidth: 1.5, borderColor: "#D4F0DD", backgroundColor: "#fff" }}
          >
            <TextInput
              multiline
              numberOfLines={5}
              placeholder="Tell us what happened..."
              placeholderTextColor="#9CA3AF"
              value={description}
              onChangeText={(t) => t.length <= 500 && setDescription(t)}
              className="text-[15px]"
              style={{ color: "#1F2937", minHeight: 100, textAlignVertical: "top" }}
            />
            <Text className="text-[12px] text-right mt-2" style={{ color: "#9CA3AF" }}>
              {description.length}/500
            </Text>
          </View>

          {/* Supporting Evidence */}
          <Text className="text-[16px] font-bold mt-5 mb-3" style={{ color: "#1F2937" }}>
            Add supporting evidence{" "}
            <Text className="font-normal" style={{ color: "#6B7280" }}>
              (optional)
            </Text>
          </Text>
          <TouchableOpacity
            activeOpacity={0.7}
            className="items-center justify-center py-8 rounded-2xl mb-5"
            style={{
              borderWidth: 1.5,
              borderColor: "#D4F0DD",
              borderStyle: "dashed",
            }}
          >
            <Ionicons name="cloud-upload-outline" size={32} color="#9CA3AF" />
            <Text className="text-[15px] font-semibold mt-3" style={{ color: "#1F2937" }}>
              Upload screenshot or receipt
            </Text>
            <Text className="text-[13px] mt-1" style={{ color: "#6B7280" }}>
              PNG, JPG or PDF (Max 5MB)
            </Text>
          </TouchableOpacity>

          {/* Transaction ID */}
          <Text className="text-[16px] font-bold mb-3" style={{ color: "#1F2937" }}>
            Transaction ID{" "}
            <Text className="font-normal" style={{ color: "#6B7280" }}>
              (optional)
            </Text>
          </Text>
          <View
            className="rounded-2xl px-4 py-4 mb-8"
            style={{ borderWidth: 1.5, borderColor: "#D4F0DD", backgroundColor: "#fff" }}
          >
            <TextInput
              placeholder="e.g. TXN1234567890"
              placeholderTextColor="#9CA3AF"
              value={transactionId}
              onChangeText={setTransactionId}
              className="text-[15px]"
              style={{ color: "#1F2937" }}
            />
          </View>

          {/* Submit */}
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleSubmit}
            className="py-4 rounded-2xl items-center mb-3"
            style={{ backgroundColor: "#07B33B" }}
          >
            <Text className="text-[17px] font-bold text-white">Submit Ticket</Text>
          </TouchableOpacity>
          <Text className="text-center text-[13px]" style={{ color: "#6B7280" }}>
            We typically respond within 2-24 hours
          </Text>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
