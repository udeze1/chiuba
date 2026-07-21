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
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = ["image/png", "image/jpeg", "image/jpg", "application/pdf"];

type PickedAttachment = {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
};

const TOPICS = [
  "Transactions & Payments",
  "Account & Profile",
  "Wallet & Balance",
  "Savings & Groups",
  "Cards & Withdrawals",
  "KYC & Verification",
  "Feedback & Suggestions",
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
  "Feedback & Suggestions": [
    "General feedback",
    "Feature request",
    "App experience issue",
    "Other feedback",
  ],
};

export function ContactSupportScreen({
  navigation,
  route,
}: RootStackScreenProps<"ContactSupport">) {
  const { tokens } = useTheme();
  const initialTopic = route.params?.topic ?? "Transactions & Payments";
  const [selectedTopic, setSelectedTopic] = useState(initialTopic);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState(ISSUES[initialTopic][0]);
  const [description, setDescription] = useState("");
  const [transactionId, setTransactionId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [attachment, setAttachment] = useState<PickedAttachment | null>(null);

  const handlePickAttachment = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ALLOWED_MIME_TYPES,
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets?.[0]) return;

    const file = result.assets[0];
    const mimeType = file.mimeType ?? "";
    if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
      Alert.alert("Unsupported file", "Please choose a PNG, JPG, or PDF file.");
      return;
    }
    if ((file.size ?? 0) > MAX_ATTACHMENT_BYTES) {
      Alert.alert("File too large", "Attachments must be 5MB or smaller.");
      return;
    }

    setAttachment({ uri: file.uri, name: file.name, mimeType, size: file.size ?? 0 });
  };

  // Ticket creation always succeeds or fails as its own step — an attachment
  // upload failure afterward must never look like the whole submission
  // failed, since the ticket genuinely was created. Errors here surface as a
  // softer, separate warning instead of blocking the success flow.
  const uploadAttachment = async (ticketId: string) => {
    if (!attachment) return;

    const { uploadUrl, path } = await apiRequest<{ uploadUrl: string; path: string }>(
      `/support/upload-url?contentType=${encodeURIComponent(attachment.mimeType)}`
    );

    const fileResponse = await fetch(attachment.uri);
    const blob = await fileResponse.blob();
    const putResult = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": attachment.mimeType },
      body: blob,
    });
    if (!putResult.ok) throw new Error("Upload failed");

    await apiRequest(`/support/tickets/${ticketId}/attachments`, {
      method: "POST",
      body: { fileUrl: path, fileType: attachment.mimeType },
    });
  };

  const handleTopicSelect = (topic: string) => {
    setSelectedTopic(topic);
    setSelectedIssue(ISSUES[topic][0]);
    setDropdownOpen(false);
  };

  const handleSubmit = async () => {
    if (!description.trim()) {
      Alert.alert("Required", "Please describe your issue before submitting.");
      return;
    }
    setSubmitting(true);
    try {
      const created = await apiRequest<{ ticketId: string }>("/support/tickets", {
        method: "POST",
        body: {
          topic: selectedTopic,
          issue: selectedIssue,
          description: description.trim(),
          transactionId: transactionId.trim() || undefined,
        },
      });

      let attachmentWarning = "";
      if (attachment) {
        try {
          await uploadAttachment(created.ticketId);
        } catch {
          attachmentWarning = " Your ticket was submitted, but the attachment couldn't be uploaded — you can add it later from the ticket.";
        }
      }

      Alert.alert(
        "Ticket Submitted",
        `We typically respond within 2-24 hours. You can track your ticket in My Tickets.${attachmentWarning}`,
        [{ text: "OK", onPress: () => navigation.navigate("MyTickets") }]
      );
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't submit right now. Check your connection and try again.";
      Alert.alert("Submission failed", message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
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
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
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
          <Text style={[typography.display, { fontSize: 28, lineHeight: 32, color: tokens.primaryDark }]}>
            Contact Support
          </Text>
          <Text style={[typography.body, { marginTop: 4, marginBottom: 20, color: tokens.textSecondary }]}>
            Tell us how we can help
          </Text>

          {/* Security Banner */}
          <View
            className="flex-row items-center px-4 py-4 rounded-2xl mb-6"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
          >
            <View
              className="w-10 h-10 rounded-xl items-center justify-center mr-3"
              style={{ backgroundColor: tokens.primaryLight }}
            >
              <Ionicons name="shield-checkmark-outline" size={20} color={tokens.primary} />
            </View>
            <View className="flex-1">
              <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.primaryDark }]}>
                Your information is safe with us
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                All tickets are encrypted and secure
              </Text>
            </View>
          </View>

          {/* Topic Dropdown */}
          <Text style={[typography.cardTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            What do you need help with?
          </Text>

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => setDropdownOpen(!dropdownOpen)}
            className="flex-row items-center justify-between px-4 py-4 rounded-2xl mb-1"
            style={{
              backgroundColor: tokens.surface,
              borderWidth: 1.5,
              borderColor: dropdownOpen ? tokens.primary : tokens.border,
            }}
          >
            <Text style={[typography.body, { color: tokens.textPrimary }]}>
              {selectedTopic}
            </Text>
            <Ionicons
              name={dropdownOpen ? "chevron-up" : "chevron-down"}
              size={18}
              color={tokens.textSecondary}
            />
          </TouchableOpacity>

          {dropdownOpen && (
            <View
              className="rounded-2xl overflow-hidden mb-2"
              style={{ borderWidth: 1, borderColor: tokens.border }}
            >
              {TOPICS.map((topic, index) => (
                <TouchableOpacity
                  key={topic}
                  activeOpacity={0.7}
                  onPress={() => handleTopicSelect(topic)}
                  className="px-4 py-4"
                  style={{
                    borderBottomWidth: index < TOPICS.length - 1 ? 1 : 0,
                    borderBottomColor: tokens.border,
                  }}
                >
                  <Text
                    style={[
                      typography.body,
                      { color: topic === selectedTopic ? tokens.primary : tokens.textPrimary, fontWeight: topic === selectedTopic ? "700" : "400" },
                    ]}
                  >
                    {topic}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Issue Radio List */}
          <Text style={[typography.cardTitle, { marginTop: 16, marginBottom: 12, color: tokens.textPrimary }]}>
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
                  backgroundColor: isSelected ? tokens.card : tokens.surface,
                  borderWidth: 1.5,
                  borderColor: isSelected ? tokens.primary : tokens.border,
                }}
              >
                <View
                  className="w-5 h-5 rounded-full items-center justify-center mr-3"
                  style={{
                    borderWidth: 2,
                    borderColor: isSelected ? tokens.primary : tokens.disabled,
                  }}
                >
                  {isSelected && (
                    <View
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: tokens.primary }}
                    />
                  )}
                </View>
                <Text
                  style={[typography.body, { color: tokens.textPrimary, fontWeight: isSelected ? "600" : "400" }]}
                >
                  {issue}
                </Text>
              </TouchableOpacity>
            );
          })}

          {/* Describe Issue */}
          <Text style={[typography.cardTitle, { marginTop: 8, marginBottom: 12, color: tokens.textPrimary }]}>
            Describe your issue
          </Text>
          <View
            className="rounded-2xl px-4 pt-4 pb-3"
            style={{ borderWidth: 1.5, borderColor: tokens.border, backgroundColor: tokens.surface }}
          >
            <TextInput
              multiline
              numberOfLines={5}
              placeholder="Tell us what happened..."
              placeholderTextColor={tokens.textSecondary}
              value={description}
              onChangeText={(t) => t.length <= 500 && setDescription(t)}
              style={[typography.body, { color: tokens.textPrimary, minHeight: 100, textAlignVertical: "top" }]}
            />
            <Text style={[typography.caption, { textAlign: "right", marginTop: 8, color: tokens.textSecondary }]}>
              {description.length}/500
            </Text>
          </View>

          {/* Supporting Evidence */}
          <Text style={[typography.cardTitle, { marginTop: 20, marginBottom: 12, color: tokens.textPrimary }]}>
            Add supporting evidence{" "}
            <Text style={{ fontWeight: "400", color: tokens.textSecondary }}>
              (optional)
            </Text>
          </Text>
          {attachment ? (
            <View
              className="flex-row items-center px-4 py-4 rounded-2xl mb-5"
              style={{ borderWidth: 1.5, borderColor: tokens.primary, backgroundColor: tokens.card }}
            >
              <Ionicons
                name={attachment.mimeType === "application/pdf" ? "document-text-outline" : "image-outline"}
                size={24}
                color={tokens.primary}
              />
              <Text style={[typography.body, { flex: 1, marginLeft: 12, color: tokens.textPrimary }]} numberOfLines={1}>
                {attachment.name}
              </Text>
              <TouchableOpacity activeOpacity={0.7} onPress={() => setAttachment(null)} hitSlop={8}>
                <Ionicons name="close-circle" size={22} color={tokens.textSecondary} />
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={handlePickAttachment}
              className="items-center justify-center py-8 rounded-2xl mb-5"
              style={{
                borderWidth: 1.5,
                borderColor: tokens.border,
                borderStyle: "dashed",
              }}
            >
              <Ionicons name="cloud-upload-outline" size={32} color={tokens.textSecondary} />
              <Text style={[typography.cardTitle, { fontSize: 15, marginTop: 12, color: tokens.textPrimary }]}>
                Upload screenshot or receipt
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 4, color: tokens.textSecondary }]}>
                PNG, JPG or PDF (Max 5MB)
              </Text>
            </TouchableOpacity>
          )}

          {/* Transaction ID */}
          <Text style={[typography.cardTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Transaction ID{" "}
            <Text style={{ fontWeight: "400", color: tokens.textSecondary }}>
              (optional)
            </Text>
          </Text>
          <View
            className="rounded-2xl px-4 py-4 mb-8"
            style={{ borderWidth: 1.5, borderColor: tokens.border, backgroundColor: tokens.surface }}
          >
            <TextInput
              placeholder="e.g. TXN1234567890"
              placeholderTextColor={tokens.textSecondary}
              value={transactionId}
              onChangeText={setTransactionId}
              style={[typography.body, { color: tokens.textPrimary }]}
            />
          </View>

          {/* Submit */}
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleSubmit}
            disabled={submitting}
            className="py-4 rounded-full items-center mb-3"
            style={{ backgroundColor: tokens.primary, opacity: submitting ? 0.7 : 1 }}
          >
            {submitting ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text style={[typography.button, { fontSize: 17, color: tokens.onPrimary }]}>Submit Ticket</Text>
            )}
          </TouchableOpacity>
          <Text style={[typography.secondaryBody, { textAlign: "center", color: tokens.textSecondary }]}>
            We typically respond within 2-24 hours
          </Text>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
