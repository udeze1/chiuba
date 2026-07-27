import { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, Share, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { categoryVisual, formatNaira, STATUS_VISUAL } from "../lib/statementDisplay";

export function TransactionDetailsScreen({ navigation, route }: RootStackScreenProps<"TransactionDetails">) {
  const { tokens } = useTheme();
  const {
    transactionId, reference, amount, isCredit, status, category,
    description, counterparty, feeAmount, channel, balanceAfter, createdAt,
  } = route.params;

  const [downloading, setDownloading] = useState(false);
  const visual = categoryVisual(category);
  const statusVisual = STATUS_VISUAL[status];
  const statusColor = { success: tokens.success, warning: tokens.warning, error: tokens.error, neutral: tokens.textSecondary }[statusVisual.tone];
  const date = new Date(createdAt);
  const dateLabel = date.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" });
  const timeLabel = date.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" });

  const fields: { label: string; value: string }[] = [
    { label: "Reference ID", value: reference ?? "—" },
    { label: "Transaction ID", value: transactionId.slice(0, 13).toUpperCase() },
    { label: "Category", value: visual.title },
    { label: "Date & Time", value: `${dateLabel} · ${timeLabel}` },
    ...(counterparty ? [{ label: isCredit ? "Sender" : "Recipient", value: counterparty }] : []),
    { label: "Narration", value: description },
    { label: "Fees", value: feeAmount > 0 ? formatNaira(feeAmount) : "None" },
    { label: "Channel", value: channel },
    ...(balanceAfter !== null ? [{ label: "Balance After", value: formatNaira(balanceAfter) }] : []),
  ];

  const receiptText = () => {
    const lines = fields.map((f) => `${f.label}: ${f.value}`).join("\n");
    return `CHiUBA Transaction\n\n${visual.title}\n${isCredit ? "+" : "-"}${formatNaira(amount)}\nStatus: ${statusVisual.label}\n\n${lines}`;
  };

  const handleShare = async () => {
    try {
      await Share.share({ message: receiptText() });
    } catch {}
  };

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const html = `
        <html><body style="font-family: -apple-system, sans-serif; padding: 24px;">
          <h2 style="color:#07B33B;">CHiUBA Transaction Receipt</h2>
          <p style="font-size:22px; font-weight:700; color:${isCredit ? "#07B33B" : "#1F2937"};">
            ${isCredit ? "+" : "-"}${formatNaira(amount)}
          </p>
          <p style="color:#6B7280;">${visual.title} · ${statusVisual.label}</p>
          <hr />
          ${fields.map((f) => `<p><strong>${f.label}:</strong> ${f.value}</p>`).join("")}
        </body></html>
      `;
      const { uri } = await Print.printToFileAsync({ html });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: "Download Receipt" });
      } else {
        Alert.alert("Not available", "File sharing isn't available on this device.");
      }
    } catch {
      Alert.alert("Couldn't generate receipt", "Please try again.");
    } finally {
      setDownloading(false);
    }
  };

  const handleReportIssue = () => {
    navigation.navigate("ContactSupport", { topic: "Transactions & Payments" });
  };

  const handleRepeat = () => {
    if (!counterparty) return;
    // counterparty is the real account number from this past transaction,
    // not a name — ChiubaTransferScreen re-resolves the real recipient name
    // from it rather than displaying the raw account number as if it were one.
    navigation.navigate("ChiubaTransfer", { selectedRecipient: { accountNumber: counterparty } });
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <View
        style={{
          flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14,
          backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { flex: 1, textAlign: "center", fontSize: 18, color: tokens.primaryDark, marginRight: 24 }]}>
          Transaction Details
        </Text>
      </View>

      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
        <View
          style={{
            backgroundColor: tokens.surface, borderRadius: 24, overflow: "hidden",
            shadowColor: "#000", shadowOpacity: 0.07, shadowRadius: 20, shadowOffset: { width: 0, height: 6 }, elevation: 5,
          }}
        >
          <View style={{ alignItems: "center", paddingTop: 36, paddingBottom: 28, paddingHorizontal: 24 }}>
            <View style={{ width: 68, height: 68, borderRadius: 22, backgroundColor: visual.bg, alignItems: "center", justifyContent: "center", marginBottom: 18 }}>
              <Ionicons name={visual.icon} size={32} color={visual.color} />
            </View>

            <Text style={[typography.display, { fontSize: 36, lineHeight: 40, color: isCredit ? tokens.success : tokens.textPrimary, letterSpacing: -0.5, marginBottom: 6 }]}>
              {isCredit ? "+" : "-"}{formatNaira(amount)}
            </Text>

            <Text style={[typography.body, { marginBottom: 14, color: tokens.textSecondary }]}>{visual.title}</Text>

            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, backgroundColor: `${statusColor}26`, gap: 5 }}>
              <Ionicons name={statusVisual.icon} size={15} color={statusColor} />
              <Text style={[typography.label, { color: statusColor }]}>{statusVisual.label}</Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: tokens.background, marginLeft: -10 }} />
            <View style={{ flex: 1, borderStyle: "dashed", borderWidth: 1, borderColor: tokens.border, height: 0 }} />
            <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: tokens.background, marginRight: -10 }} />
          </View>

          <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24 }}>
            {fields.map((field, index) => (
              <View
                key={index}
                style={{
                  flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start",
                  paddingVertical: 14, borderBottomWidth: index < fields.length - 1 ? 1 : 0, borderBottomColor: tokens.border,
                }}
              >
                <Text style={[typography.secondaryBody, { fontSize: 14, color: tokens.textSecondary, flex: 1 }]}>{field.label}</Text>
                <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.textPrimary, flex: 1, textAlign: "right" }]} numberOfLines={2}>
                  {field.value}
                </Text>
              </View>
            ))}
          </View>
        </View>

        <View style={{ marginTop: 20, gap: 10 }}>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={handleShare}
              style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", borderRadius: 9999, paddingVertical: 16, backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border, gap: 8 }}
            >
              <Ionicons name="share-outline" size={20} color={tokens.primary} />
              <Text style={[typography.button, { color: tokens.primary }]}>Share</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.8}
              onPress={handleDownload}
              disabled={downloading}
              style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", borderRadius: 9999, paddingVertical: 16, backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border, gap: 8, opacity: downloading ? 0.6 : 1 }}
            >
              <Ionicons name="download-outline" size={20} color={tokens.primary} />
              <Text style={[typography.button, { color: tokens.primary }]}>{downloading ? "Preparing…" : "Download"}</Text>
            </TouchableOpacity>
          </View>

          {category === "transfers" && counterparty ? (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={handleRepeat}
              style={{ borderRadius: 9999, paddingVertical: 16, alignItems: "center", backgroundColor: tokens.primary }}
            >
              <Text style={[typography.button, { color: tokens.onPrimary }]}>Repeat Transfer</Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity activeOpacity={0.7} onPress={handleReportIssue} style={{ alignItems: "center", paddingVertical: 12 }}>
            <Text style={[typography.button, { color: tokens.error }]}>Report an Issue</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
