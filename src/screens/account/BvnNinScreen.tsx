import { View, Text, TouchableOpacity, ScrollView, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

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

function VerifiedBadge({ tokens }: { tokens: ThemeTokens }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: tokens.card,
        borderRadius: 20,
        paddingHorizontal: 10,
        paddingVertical: 4,
        alignSelf: "flex-start",
      }}
    >
      <Ionicons name="checkmark-circle" size={13} color={tokens.primary} />
      <Text
        style={[typography.smallLabel, { color: tokens.primary, marginLeft: 4 }]}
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
  tokens,
}: {
  iconName: keyof typeof Ionicons.glyphMap;
  title: string;
  number: string;
  note?: string;
  onCopy: () => void;
  last?: boolean;
  tokens: ThemeTokens;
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
              backgroundColor: tokens.card,
              alignItems: "center",
              justifyContent: "center",
              marginRight: 10,
            }}
          >
            <Ionicons name={iconName} size={18} color={tokens.primary} />
          </View>
          <Text
            style={[typography.label, { color: tokens.textSecondary }]}
          >
            {title}
          </Text>
        </View>
        <VerifiedBadge tokens={tokens} />
      </View>

      {/* Number display */}
      <Text
        style={[
          typography.display,
          { color: tokens.primaryDark, letterSpacing: 3, marginBottom: 6 },
        ]}
      >
        {formatDocNumber(number)}
      </Text>

      {/* Note (e.g. linked bank) */}
      {note && (
        <Text
          style={[typography.caption, { color: tokens.textSecondary, marginBottom: 14 }]}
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
          backgroundColor: tokens.surface,
          borderWidth: 1,
          borderColor: tokens.border,
          borderRadius: 20,
          paddingHorizontal: 14,
          paddingVertical: 7,
        }}
      >
        <Ionicons name="copy-outline" size={14} color={tokens.primary} />
        <Text
          style={[typography.label, { color: tokens.primary, marginLeft: 6 }]}
        >
          Copy
        </Text>
      </TouchableOpacity>

      {/* Divider — only between sections */}
      {!last && (
        <View
          style={{
            height: 1,
            backgroundColor: tokens.border,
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
  const { tokens } = useTheme();

  async function copyBvn() {
    await Clipboard.setStringAsync(IDENTITY.bvn);
    Alert.alert("Copied", "BVN copied to clipboard");
  }

  async function copyNin() {
    await Clipboard.setStringAsync(IDENTITY.nin);
    Alert.alert("Copied", "NIN copied to clipboard");
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: tokens.surface,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { color: tokens.primaryDark, fontSize: 18 }]}>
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
            backgroundColor: `${tokens.warning}1A`,
            borderRadius: 14,
            padding: 14,
            marginBottom: 20,
            borderWidth: 1,
            borderColor: `${tokens.warning}4D`,
          }}
        >
          <Ionicons name="warning-outline" size={18} color={tokens.warning} style={{ marginTop: 1 }} />
          <Text
            style={[
              typography.secondaryBody,
              { flex: 1, color: tokens.textPrimary, marginLeft: 10 },
            ]}
          >
            Keep this information private. Never share your BVN or NIN with
            anyone — not even CHiUBA staff.
          </Text>
        </View>

        {/* Single card containing BVN + divider + NIN */}
        <View
          style={{
            backgroundColor: tokens.surface,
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
            tokens={tokens}
          />
          <DocSection
            iconName="card-outline"
            title="National Identity Number (NIN)"
            number={IDENTITY.nin}
            onCopy={copyNin}
            last
            tokens={tokens}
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
          <Ionicons name="lock-closed-outline" size={14} color={tokens.textSecondary} />
          <Text
            style={[typography.caption, { color: tokens.textSecondary, marginLeft: 6, flex: 1 }]}
          >
            This screen required your transaction PIN to open and is protected
            from screenshots.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
