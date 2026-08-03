import { View, Text, TouchableOpacity, ScrollView, Share } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";

type ReceiptField = {
  label: string;
  value: string;
  valueColor?: string;
};

export function ReceiptScreen({ navigation, route }: RootStackScreenProps<"Receipt">) {
  const { tokens } = useTheme();
  const {
    transactionType,
    amount,
    isCredit,
    status,
    iconName,
    iconBg,
    iconColor,
    fields,
    reference,
    timestamp,
  } = route.params;

  const statusConfig = {
    successful: { label: "Successful", color: tokens.success, bg: `${tokens.success}26`, icon: "checkmark-circle" as const },
    failed:     { label: "Failed",     color: tokens.error,   bg: `${tokens.error}26`,   icon: "close-circle" as const },
    pending:    { label: "Pending",    color: tokens.warning, bg: `${tokens.warning}26`, icon: "time" as const },
  }[status];

  const handleShare = async () => {
    const fieldLines = fields.map((f) => `${f.label}: ${f.value}`).join("\n");
    const message = `Chiuba Receipt\n\n${transactionType}\nAmount: ${amount}\nStatus: ${statusConfig.label}\n\n${fieldLines}\n\nReference: ${reference}\n${timestamp}`;
    try {
      await Share.share({ message });
    } catch {}
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 14,
          backgroundColor: tokens.surface,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text
          style={[typography.screenTitle, { flex: 1, textAlign: "center", fontSize: 18, color: tokens.primaryDark, marginRight: 24 }]}
        >
          Receipt
        </Text>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
      >
        {/* Receipt Card */}
        <View
          style={{
            backgroundColor: tokens.surface,
            borderRadius: 24,
            overflow: "hidden",
            shadowColor: "#000",
            shadowOpacity: 0.07,
            shadowRadius: 20,
            shadowOffset: { width: 0, height: 6 },
            elevation: 5,
          }}
        >
          {/* Top Hero */}
          <View
            style={{
              alignItems: "center",
              paddingTop: 36,
              paddingBottom: 28,
              paddingHorizontal: 24,
              backgroundColor: tokens.surface,
            }}
          >
            <View
              style={{
                width: 68,
                height: 68,
                borderRadius: 22,
                backgroundColor: iconBg,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 18,
              }}
            >
              <Ionicons name={iconName as any} size={32} color={iconColor} />
            </View>

            <Text
              style={[
                typography.display,
                { fontSize: 36, lineHeight: 40, color: isCredit ? tokens.success : tokens.textPrimary, letterSpacing: -0.5, marginBottom: 6 },
              ]}
            >
              {isCredit ? "+" : "-"}{amount}
            </Text>

            <Text style={[typography.body, { marginBottom: 14, color: tokens.textSecondary }]}>
              {transactionType}
            </Text>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingHorizontal: 14,
                paddingVertical: 6,
                borderRadius: 20,
                backgroundColor: statusConfig.bg,
                gap: 5,
              }}
            >
              <Ionicons name={statusConfig.icon} size={15} color={statusConfig.color} />
              <Text style={[typography.label, { color: statusConfig.color }]}>
                {statusConfig.label}
              </Text>
            </View>
          </View>

          {/* Tear line */}
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 0 }}>
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                backgroundColor: tokens.background,
                marginLeft: -10,
              }}
            />
            <View
              style={{
                flex: 1,
                borderStyle: "dashed",
                borderWidth: 1,
                borderColor: tokens.border,
                height: 0,
              }}
            />
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                backgroundColor: tokens.background,
                marginRight: -10,
              }}
            />
          </View>

          {/* Fields */}
          <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24 }}>
            {fields.map((field, index) => (
              <View
                key={index}
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  paddingVertical: 14,
                  borderBottomWidth: index < fields.length - 1 ? 1 : 0,
                  borderBottomColor: tokens.border,
                }}
              >
                <Text style={[typography.secondaryBody, { fontSize: 14, color: tokens.textSecondary, flex: 1 }]}>
                  {field.label}
                </Text>
                <Text
                  style={[
                    typography.cardTitle,
                    { fontSize: 14, color: field.valueColor ?? tokens.textPrimary, flex: 1, textAlign: "right" },
                  ]}
                  numberOfLines={2}
                >
                  {field.value}
                </Text>
              </View>
            ))}
          </View>

          {/* Reference + Timestamp footer */}
          <View
            style={{
              backgroundColor: tokens.background,
              paddingHorizontal: 24,
              paddingVertical: 16,
              alignItems: "center",
              gap: 4,
            }}
          >
            <Text style={[typography.smallLabel, { color: tokens.textSecondary }]}>
              REFERENCE
            </Text>
            <Text style={[typography.label, { color: tokens.textPrimary }]}>
              {reference}
            </Text>
            <Text style={[typography.caption, { marginTop: 4, color: tokens.textSecondary }]}>
              {timestamp}
            </Text>

            {/* CHiUBA brand mark */}
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 12, gap: 5 }}>
              <View
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 5,
                  backgroundColor: tokens.primary,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name="shield-checkmark" size={11} color={tokens.onPrimary} />
              </View>
              <Text style={[typography.smallLabel, { fontSize: 12, color: tokens.primary }]}>
                Chiuba · Secured & Verified
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Bottom Buttons */}
      <View
        style={{
          backgroundColor: tokens.surface,
          borderTopWidth: 1,
          borderTopColor: tokens.border,
          paddingHorizontal: 20,
          paddingTop: 14,
          paddingBottom: 28,
          gap: 10,
        }}
      >
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleShare}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 16,
            paddingVertical: 16,
            backgroundColor: tokens.card,
            borderWidth: 1,
            borderColor: tokens.border,
            gap: 8,
          }}
        >
          <Ionicons name="share-outline" size={20} color={tokens.primary} />
          <Text style={[typography.button, { color: tokens.primary }]}>
            Share Receipt
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => navigation.popToTop()}
          style={{
            borderRadius: 16,
            paddingVertical: 16,
            alignItems: "center",
            backgroundColor: tokens.primary,
          }}
        >
          <Text style={[typography.button, { color: tokens.onPrimary }]}>Done</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}
