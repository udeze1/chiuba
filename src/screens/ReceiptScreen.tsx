import { View, Text, TouchableOpacity, ScrollView, Share } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";

type ReceiptField = {
  label: string;
  value: string;
  valueColor?: string;
};

export function ReceiptScreen({ navigation, route }: RootStackScreenProps<"Receipt">) {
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
    successful: { label: "Successful", color: "#07B33B", bg: "#EAF9EF", icon: "checkmark-circle" as const },
    failed:     { label: "Failed",     color: "#DC2626", bg: "#FEE2E2", icon: "close-circle" as const },
    pending:    { label: "Pending",    color: "#B45309", bg: "#FEF3C7", icon: "time" as const },
  }[status];

  const handleShare = async () => {
    const fieldLines = fields.map((f) => `${f.label}: ${f.value}`).join("\n");
    const message = `CHiUBA Receipt\n\n${transactionType}\nAmount: ${amount}\nStatus: ${statusConfig.label}\n\n${fieldLines}\n\nReference: ${reference}\n${timestamp}`;
    try {
      await Share.share({ message });
    } catch {}
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F9FAFB" }}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 14,
          backgroundColor: "#fff",
          borderBottomWidth: 1,
          borderBottomColor: "#F3F4F6",
        }}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <Text
          style={{
            flex: 1,
            textAlign: "center",
            fontSize: 18,
            fontWeight: "700",
            color: "#0B5D2A",
            marginRight: 24,
          }}
        >
          Receipt
        </Text>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
      >
        {/* Receipt Card */}
        <View
          style={{
            backgroundColor: "#fff",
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
              backgroundColor: "#fff",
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
              style={{
                fontSize: 36,
                fontWeight: "800",
                color: isCredit ? "#07B33B" : "#0B5D2A",
                letterSpacing: -0.5,
                marginBottom: 6,
              }}
            >
              {isCredit ? "+" : "-"}{amount}
            </Text>

            <Text style={{ fontSize: 15, color: "#6B7280", marginBottom: 14 }}>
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
              <Text style={{ fontSize: 13, fontWeight: "700", color: statusConfig.color }}>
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
                backgroundColor: "#F9FAFB",
                marginLeft: -10,
              }}
            />
            <View
              style={{
                flex: 1,
                borderStyle: "dashed",
                borderWidth: 1,
                borderColor: "#E5E7EB",
                height: 0,
              }}
            />
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                backgroundColor: "#F9FAFB",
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
                  borderBottomColor: "#F3F4F6",
                }}
              >
                <Text style={{ fontSize: 14, color: "#6B7280", flex: 1 }}>
                  {field.label}
                </Text>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "700",
                    color: field.valueColor ?? "#1F2937",
                    flex: 1,
                    textAlign: "right",
                  }}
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
              backgroundColor: "#F9FAFB",
              paddingHorizontal: 24,
              paddingVertical: 16,
              alignItems: "center",
              gap: 4,
            }}
          >
            <Text style={{ fontSize: 11, color: "#9CA3AF", fontWeight: "600", letterSpacing: 0.5 }}>
              REFERENCE
            </Text>
            <Text style={{ fontSize: 13, fontWeight: "700", color: "#1F2937" }}>
              {reference}
            </Text>
            <Text style={{ fontSize: 12, color: "#9CA3AF", marginTop: 4 }}>
              {timestamp}
            </Text>

            {/* CHiUBA brand mark */}
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 12, gap: 5 }}>
              <View
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 5,
                  backgroundColor: "#07B33B",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name="shield-checkmark" size={11} color="#fff" />
              </View>
              <Text style={{ fontSize: 12, fontWeight: "700", color: "#07B33B" }}>
                CHiUBA · Secured & Verified
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Bottom Buttons */}
      <View
        style={{
          backgroundColor: "#fff",
          borderTopWidth: 1,
          borderTopColor: "#F3F4F6",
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
            backgroundColor: "#EAF9EF",
            borderWidth: 1,
            borderColor: "#D4F0DD",
            gap: 8,
          }}
        >
          <Ionicons name="share-outline" size={20} color="#07B33B" />
          <Text style={{ fontSize: 16, fontWeight: "700", color: "#07B33B" }}>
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
            backgroundColor: "#07B33B",
          }}
        >
          <Text style={{ fontSize: 16, fontWeight: "700", color: "#fff" }}>Done</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}
