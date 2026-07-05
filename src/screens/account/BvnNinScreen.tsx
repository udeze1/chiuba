import { View, Text, TouchableOpacity, ScrollView, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import type { RootStackScreenProps } from "../../navigation/types";

// Mock identity data (real app pulls from user profile)
const IDENTITY = {
  bvn: "23045678910",
  bvnLinkedBank: "Polaris Bank",
  nin: "12345678901",
};

function formatDocNumber(num: string) {
  // e.g. "23045678910" → "2304 5678 910"
  return num.replace(/(\d{4})(\d{4})(\d{3})/, "$1 $2 $3");
}

function VerifiedBadge() {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: "#EAF9EF",
        borderRadius: 20,
        paddingHorizontal: 10,
        paddingVertical: 4,
        alignSelf: "flex-start",
      }}
    >
      <Ionicons name="checkmark-circle" size={13} color="#07B33B" />
      <Text
        style={{ fontSize: 11, fontWeight: "700", color: "#07B33B", marginLeft: 4 }}
      >
        Verified
      </Text>
    </View>
  );
}

function DocSection({
  iconName,
  title,
  number,
  note,
  onCopy,
  last,
}: {
  iconName: keyof typeof Ionicons.glyphMap;
  title: string;
  number: string;
  note?: string;
  onCopy: () => void;
  last?: boolean;
}) {
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 20 }}>
      {/* Title row */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 14,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              backgroundColor: "#EAF9EF",
              alignItems: "center",
              justifyContent: "center",
              marginRight: 10,
            }}
          >
            <Ionicons name={iconName} size={18} color="#07B33B" />
          </View>
          <Text
            style={{ fontSize: 13, fontWeight: "700", color: "#6B7280" }}
          >
            {title}
          </Text>
        </View>
        <VerifiedBadge />
      </View>

      {/* Number display */}
      <Text
        style={{
          fontSize: 28,
          fontWeight: "800",
          color: "#0B5D2A",
          letterSpacing: 3,
          marginBottom: 6,
        }}
      >
        {formatDocNumber(number)}
      </Text>

      {/* Note (e.g. linked bank) */}
      {note && (
        <Text
          style={{ fontSize: 12, color: "#9CA3AF", marginBottom: 14 }}
        >
          {note}
        </Text>
      )}

      {/* Copy button */}
      <TouchableOpacity
        onPress={onCopy}
        activeOpacity={0.7}
        style={{
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          backgroundColor: "#F3F4F6",
          borderRadius: 20,
          paddingHorizontal: 14,
          paddingVertical: 7,
        }}
      >
        <Ionicons name="copy-outline" size={14} color="#07B33B" />
        <Text
          style={{
            fontSize: 13,
            fontWeight: "700",
            color: "#07B33B",
            marginLeft: 6,
          }}
        >
          Copy
        </Text>
      </TouchableOpacity>

      {/* Grey divider — only between sections */}
      {!last && (
        <View
          style={{
            height: 1,
            backgroundColor: "#E5E7EB",
            marginTop: 20,
            marginHorizontal: -20,
          }}
        />
      )}
    </View>
  );
}

export function BvnNinScreen({
  navigation,
}: RootStackScreenProps<"BvnNin">) {
  async function copyBvn() {
    await Clipboard.setStringAsync(IDENTITY.bvn);
    Alert.alert("Copied", "BVN copied to clipboard");
  }

  async function copyNin() {
    await Clipboard.setStringAsync(IDENTITY.nin);
    Alert.alert("Copied", "NIN copied to clipboard");
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F9FAFB" }} edges={["top"]}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: "#fff",
          borderBottomWidth: 1,
          borderBottomColor: "#F3F4F6",
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={26} color="#111827" />
        </TouchableOpacity>
        <Text style={{ fontSize: 18, fontWeight: "800", color: "#0B5D2A" }}>
          BVN & NIN
        </Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
      >
        {/* Security notice */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            backgroundColor: "#FFF7ED",
            borderRadius: 14,
            padding: 14,
            marginBottom: 20,
            borderWidth: 1,
            borderColor: "#FED7AA",
          }}
        >
          <Ionicons name="warning-outline" size={18} color="#F97316" style={{ marginTop: 1 }} />
          <Text
            style={{
              flex: 1,
              fontSize: 13,
              color: "#92400E",
              marginLeft: 10,
              lineHeight: 19,
              fontWeight: "500",
            }}
          >
            Keep this information private. Never share your BVN or NIN with
            anyone — not even CHiUBA staff.
          </Text>
        </View>

        {/* Single card containing BVN + grey line + NIN */}
        <View
          style={{
            backgroundColor: "#fff",
            borderRadius: 20,
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 16,
            shadowOffset: { width: 0, height: 4 },
            elevation: 4,
            overflow: "hidden",
          }}
        >
          <DocSection
            iconName="shield-checkmark-outline"
            title="Bank Verification Number (BVN)"
            number={IDENTITY.bvn}
            note={`Linked to ${IDENTITY.bvnLinkedBank}`}
            onCopy={copyBvn}
          />
          <DocSection
            iconName="card-outline"
            title="National Identity Number (NIN)"
            number={IDENTITY.nin}
            onCopy={copyNin}
            last
          />
        </View>

        {/* Bottom tip */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            marginTop: 20,
            paddingHorizontal: 4,
          }}
        >
          <Ionicons name="lock-closed-outline" size={14} color="#9CA3AF" />
          <Text
            style={{ fontSize: 12, color: "#9CA3AF", marginLeft: 6, flex: 1, lineHeight: 17 }}
          >
            This screen required your transaction PIN to open and is protected
            from screenshots.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
