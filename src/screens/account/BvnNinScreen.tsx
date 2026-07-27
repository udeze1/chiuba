import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { useProfile } from "../../hooks/useProfile";

// CHiUBA never stores a recoverable BVN or NIN — auth.ts computes a one-way
// SHA-256 digest before the raw value ever reaches a database write (see
// CLAUDE.md's Security Architecture entry). There is no real number for
// this screen to display or let a user copy; showing masked fake digits
// (the previous "••••••••1234"-style mock) implied a capability the backend
// deliberately doesn't have. This screen shows real verification STATUS
// only — what actually exists.
function StatusBadge({ verified, tokens }: { verified: boolean; tokens: ThemeTokens }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: verified ? tokens.card : `${tokens.error}1A`,
        borderRadius: 20,
        paddingHorizontal: 10,
        paddingVertical: 4,
        alignSelf: "flex-start",
      }}
    >
      <Ionicons name={verified ? "checkmark-circle" : "close-circle"} size={13} color={verified ? tokens.primary : tokens.error} />
      <Text
        style={[typography.smallLabel, { color: verified ? tokens.primary : tokens.error, marginLeft: 4 }]}
      >
        {verified ? "Verified" : "Not Verified"}
      </Text>
    </View>
  );
}

function DocSection({
  iconName,
  title,
  verified,
  last,
  tokens,
}: {
  iconName: keyof typeof Ionicons.glyphMap;
  title: string;
  verified: boolean;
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
          marginBottom: 10,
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
        <StatusBadge verified={verified} tokens={tokens} />
      </View>

      <Text style={[typography.body, { color: tokens.textPrimary }]}>
        {verified
          ? "Your identity has been confirmed with this document."
          : "This document hasn't been verified yet."}
      </Text>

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
  const { profile, loading } = useProfile();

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

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : (
      <ScrollView
        style={{ flex: 1 }}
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
            For your security, CHiUBA never stores or displays your actual BVN or NIN — only whether each has been verified.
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
            verified={profile?.bvnVerified ?? false}
            tokens={tokens}
          />
          <DocSection
            iconName="card-outline"
            title="National Identity Number (NIN)"
            verified={profile?.ninVerified ?? false}
            last
            tokens={tokens}
          />
        </View>

        {(!profile?.bvnVerified || !profile?.ninVerified) && (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => navigation.navigate("ContactSupport", { topic: "Identity Verification" })}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              marginTop: 16,
              backgroundColor: tokens.primary,
              borderRadius: 16,
              paddingVertical: 15,
            }}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>
              Contact Support to Verify
            </Text>
          </TouchableOpacity>
        )}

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
            This screen required your transaction PIN to open.
          </Text>
        </View>
      </ScrollView>
      )}
    </SafeAreaView>
  );
}
