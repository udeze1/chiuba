import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Switch,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Keyboard,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useState, useEffect, useRef } from "react";
import * as Clipboard from "expo-clipboard";
import {
  MOCK_CHIUBA_USERS,
  CHIUBA_RECENT_RECIPIENTS,
  USER_BALANCE,
  formatNaira,
} from "../data/mockData";
import type { RootStackScreenProps } from "../navigation/types";

const cardShadow = {
  shadowColor: "#000",
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 3 },
  elevation: 3,
};

const greenCardShadow = {
  shadowColor: "#07B33B",
  shadowOpacity: 0.3,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 6 },
  elevation: 8,
};

const greenButtonShadow = {
  shadowColor: "#07B33B",
  shadowOpacity: 0.4,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 4 },
  elevation: 6,
};

const RANDOM_NAMES = [
  "Adaeze Okonkwo", "Tunde Bakare", "Fatima Bello",
  "Chinedu Igwe", "Blessing Osagie", "Ibrahim Musa",
];

type Suggestion = { name: string; rawIdentifier: string; displayId: string };

function buildSuggestions(query: string): Suggestion[] {
  if (!query) return [];
  const q = query.toLowerCase().replace(/^@/, "");
  const results: Suggestion[] = [];

  [...CHIUBA_RECENT_RECIPIENTS]
    .sort((a, b) => b.frequency - a.frequency)
    .forEach((r) => {
      if (r.identifier.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)) {
        results.push({
          name: r.name,
          rawIdentifier: r.identifier,
          displayId: r.identifier.startsWith("0") ? r.identifier : `@${r.identifier}`,
        });
      }
    });

  Object.entries(MOCK_CHIUBA_USERS).forEach(([key, name]) => {
    const match = key.toLowerCase().includes(q) || name.toLowerCase().includes(q);
    if (match && !results.find((r) => r.name === name)) {
      results.push({
        name,
        rawIdentifier: key,
        displayId: key.startsWith("0") ? key : `@${key}`,
      });
    }
  });

  return results.slice(0, 5);
}

function isValidChiubaClipboard(text: string): boolean {
  const t = text.trim();
  return (
    /^0[7-9]\d{9}$/.test(t) ||           // Nigerian phone 11 digits
    /^@?\w{3,30}$/.test(t) && !/^\d+$/.test(t) // username
  );
}

export function ChiubaTransferScreen({
  navigation,
}: RootStackScreenProps<"ChiubaTransfer">) {
  const [balanceHidden, setBalanceHidden] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [resolvedFromList, setResolvedFromList] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [resolving, setResolving] = useState(false);
  const [amount, setAmount] = useState("");
  const [narration, setNarration] = useState("");
  const [saveBeneficiary, setSaveBeneficiary] = useState(false);
  const [clipboardValue, setClipboardValue] = useState<string | null>(null);

  const scrollViewRef = useRef<ScrollView>(null);
  const amountRef = useRef<TextInput>(null);
  const narrationRef = useRef<TextInput>(null);
  const amountY = useRef(0);
  const narrationY = useRef(0);

  function scrollToY(y: number) {
    scrollViewRef.current?.scrollTo({ y: Math.max(0, y - 80), animated: true });
  }

  // Clipboard detection on mount
  useEffect(() => {
    Clipboard.getStringAsync()
      .then((text) => {
        if (text && isValidChiubaClipboard(text)) {
          setClipboardValue(text.trim());
        }
      })
      .catch(() => {});
  }, []);

  // Smart search + async resolution
  useEffect(() => {
    if (resolvedFromList) {
      setSuggestions([]);
      return;
    }

    setSuggestions(buildSuggestions(recipient));

    if (recipient.length >= 8) {
      setResolving(true);
      setRecipientName("");
      const timer = setTimeout(() => {
        const name =
          MOCK_CHIUBA_USERS[recipient] ||
          RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
        setRecipientName(name);
        setSuggestions([]);
        setResolving(false);
        setTimeout(() => amountRef.current?.focus(), 150);
      }, 800);
      return () => clearTimeout(timer);
    } else {
      setRecipientName("");
      setResolving(false);
    }
  }, [recipient, resolvedFromList]);

  function handleRecipientChange(text: string) {
    setResolvedFromList(false);
    setRecipientName("");
    setClipboardValue(null);
    setRecipient(text);
  }

  function selectSuggestion(s: Suggestion) {
    setResolvedFromList(true);
    setRecipient(s.displayId);
    setRecipientName(s.name);
    setSuggestions([]);
    setResolving(false);
    setClipboardValue(null);
    Keyboard.dismiss();
    setTimeout(() => amountRef.current?.focus(), 220);
  }

  function pasteClipboard() {
    if (!clipboardValue) return;
    const pasted = clipboardValue;
    setClipboardValue(null);
    handleRecipientChange(pasted);
  }

  const canReview = !!recipient && !!recipientName && !!amount && parseFloat(amount) > 0;

  function handleReview() {
    const numAmount = parseFloat(amount.replace(/,/g, ""));
    if (numAmount > USER_BALANCE) {
      Alert.alert("Insufficient Balance", "You don't have enough funds for this transfer.");
      return;
    }
    navigation.navigate("TransferReview", {
      type: "chiuba",
      accountNumber: recipient,
      accountName: recipientName,
      amount: amount.replace(/,/g, ""),
      narration: narration || undefined,
    });
  }

  const recentChiuba = [...CHIUBA_RECENT_RECIPIENTS].sort((a, b) => b.frequency - a.frequency);
  const showSuggestions = suggestions.length > 0 && !recipientName;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F9FAFB" }} edges={["top"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 0}
      >
        {/* Header */}
        <View style={{ backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#F3F4F6", paddingHorizontal: 20, paddingTop: 16, paddingBottom: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <TouchableOpacity onPress={() => navigation.goBack()} style={{ height: 44, width: 44, alignItems: "center", justifyContent: "center" }} hitSlop={8}>
              <Ionicons name="arrow-back" size={26} color="#111827" />
            </TouchableOpacity>
            <Text style={{ fontSize: 19, fontWeight: "700", color: "#0B5D2A" }}>Send to CHiUBA</Text>
            <View style={{ width: 44 }} />
          </View>
        </View>

        <ScrollView
          ref={scrollViewRef}
          style={{ flex: 1 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 120, paddingHorizontal: 20, paddingTop: 20 }}
        >
          {/* Green Balance Card */}
          <View
            style={[
              greenCardShadow,
              { backgroundColor: "#07B33B", borderRadius: 20, padding: 20, marginBottom: 24 },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
              <Text style={{ fontSize: 14, fontWeight: "500", color: "rgba(255,255,255,0.8)" }}>
                Available Balance
              </Text>
              <TouchableOpacity onPress={() => setBalanceHidden(!balanceHidden)} hitSlop={8}>
                <Ionicons
                  name={balanceHidden ? "eye-off-outline" : "eye-outline"}
                  size={20}
                  color="rgba(255,255,255,0.7)"
                />
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 36, fontWeight: "800", color: "#fff", marginTop: 2 }}>
              {balanceHidden ? "•••••••" : formatNaira(USER_BALANCE)}
            </Text>
            <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.6)", marginTop: 6, fontWeight: "500" }}>
              CHiUBA Wallet
            </Text>
          </View>

          <Text style={{ fontSize: 17, fontWeight: "700", color: "#0B5D2A", marginBottom: 14 }}>
            Transfer Details
          </Text>

          {/* Clipboard paste suggestion */}
          {clipboardValue && !recipient && (
            <TouchableOpacity
              onPress={pasteClipboard}
              activeOpacity={0.75}
              style={{
                backgroundColor: "#F0FDF4",
                borderRadius: 14,
                paddingHorizontal: 16,
                paddingVertical: 11,
                marginBottom: 10,
                flexDirection: "row",
                alignItems: "center",
                borderWidth: 1,
                borderColor: "#D4F0DD",
              }}
            >
              <Text style={{ fontSize: 15, marginRight: 6 }}>📋</Text>
              <Text style={{ fontSize: 14, fontWeight: "600", color: "#0B5D2A", flex: 1 }}>
                Paste {clipboardValue}
              </Text>
              <Ionicons name="arrow-forward" size={14} color="#07B33B" />
            </TouchableOpacity>
          )}

          {/* Recipient Input */}
          <View
            style={{
              backgroundColor: "#EAF9EF",
              borderRadius: 18,
              paddingHorizontal: 20,
              paddingVertical: 16,
              marginBottom: showSuggestions ? 2 : 12,
              borderWidth: 1,
              borderColor: "#D4F0DD",
            }}
          >
            <Text style={{ fontSize: 13, color: "#6B7280", marginBottom: 6 }}>
              Phone Number or Username
            </Text>
            <TextInput
              style={{ fontSize: 18, fontWeight: "600", color: "#1F2937", padding: 0 }}
              placeholder="e.g. 08012345678 or @username"
              placeholderTextColor="#9CA3AF"
              value={recipient}
              onChangeText={handleRecipientChange}
              keyboardType="phone-pad"
              autoCapitalize="none"
              returnKeyType="next"
              onSubmitEditing={() => amountRef.current?.focus()}
            />
          </View>

          {/* Live Search Dropdown */}
          {showSuggestions && (
            <View
              style={[
                cardShadow,
                {
                  backgroundColor: "#fff",
                  borderRadius: 18,
                  overflow: "hidden",
                  marginBottom: 12,
                  borderWidth: 1,
                  borderColor: "#D4F0DD",
                },
              ]}
            >
              {suggestions.map((s, i) => (
                <TouchableOpacity
                  key={i}
                  onPress={() => selectSuggestion(s)}
                  activeOpacity={0.7}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingHorizontal: 20,
                    paddingVertical: 13,
                    borderBottomWidth: i < suggestions.length - 1 ? 1 : 0,
                    borderBottomColor: "#F3F4F6",
                  }}
                >
                  <View
                    style={{
                      height: 38,
                      width: 38,
                      borderRadius: 19,
                      backgroundColor: "#EAF9EF",
                      alignItems: "center",
                      justifyContent: "center",
                      marginRight: 12,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "700", color: "#07B33B" }}>
                      {s.name.split(" ").map((n) => n[0]).join("")}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontWeight: "700", color: "#1F2937" }}>{s.name}</Text>
                    <Text style={{ fontSize: 12, color: "#6B7280", marginTop: 1 }}>{s.displayId}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={15} color="#07B33B" />
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Resolving Indicator */}
          {resolving && (
            <View
              style={{
                backgroundColor: "#EAF9EF",
                borderRadius: 18,
                paddingHorizontal: 20,
                paddingVertical: 14,
                marginBottom: 12,
                borderWidth: 1,
                borderColor: "#D4F0DD",
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <Ionicons name="hourglass-outline" size={18} color="#07B33B" />
              <Text style={{ fontSize: 14, fontWeight: "600", color: "#07B33B", marginLeft: 10 }}>
                Finding recipient...
              </Text>
            </View>
          )}

          {/* Recipient Confirmation Card — compact, subtle badge */}
          {recipientName && !resolving && (
            <View
              style={{
                backgroundColor: "#EAF9EF",
                borderRadius: 18,
                paddingHorizontal: 16,
                paddingVertical: 12,
                marginBottom: 12,
                borderWidth: 1,
                borderColor: "#D4F0DD",
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <View
                style={{
                  height: 44,
                  width: 44,
                  borderRadius: 22,
                  backgroundColor: "#07B33B",
                  alignItems: "center",
                  justifyContent: "center",
                  marginRight: 12,
                }}
              >
                <Text style={{ color: "#fff", fontWeight: "700", fontSize: 14 }}>
                  {recipientName.split(" ").map((n) => n[0]).join("")}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: "#0B5D2A" }}>{recipientName}</Text>
                  <Ionicons name="checkmark-circle" size={16} color="#07B33B" style={{ marginLeft: 5 }} />
                </View>
                <Text style={{ fontSize: 12, color: "#6B7280", marginTop: 2 }}>
                  CHiUBA · {recipient}
                </Text>
              </View>
            </View>
          )}

          {/* Amount */}
          <View
            onLayout={(e) => { amountY.current = e.nativeEvent.layout.y; }}
            style={{
              backgroundColor: "#EAF9EF",
              borderRadius: 18,
              paddingHorizontal: 20,
              paddingVertical: 16,
              marginBottom: 12,
              borderWidth: 1,
              borderColor: "#D4F0DD",
            }}
          >
            <Text style={{ fontSize: 13, color: "#6B7280", marginBottom: 6 }}>Amount</Text>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text style={{ fontSize: 24, fontWeight: "700", color: "#9CA3AF", marginRight: 4 }}>₦</Text>
              <TextInput
                ref={amountRef}
                style={{ flex: 1, fontSize: 32, fontWeight: "800", color: "#1F2937", padding: 0 }}
                placeholder="0.00"
                placeholderTextColor="#9CA3AF"
                value={amount}
                onChangeText={setAmount}
                keyboardType="numeric"
                returnKeyType="next"
                onFocus={() => setTimeout(() => scrollToY(amountY.current), 250)}
                onSubmitEditing={() => narrationRef.current?.focus()}
              />
            </View>
          </View>

          {/* Narration */}
          <View
            onLayout={(e) => { narrationY.current = e.nativeEvent.layout.y; }}
            style={{
              backgroundColor: "#EAF9EF",
              borderRadius: 18,
              paddingHorizontal: 20,
              paddingVertical: 16,
              marginBottom: 12,
              borderWidth: 1,
              borderColor: "#D4F0DD",
            }}
          >
            <Text style={{ fontSize: 13, color: "#6B7280", marginBottom: 6 }}>
              Narration <Text style={{ color: "#9CA3AF" }}>(Optional)</Text>
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <TextInput
                ref={narrationRef}
                style={{ flex: 1, fontSize: 17, fontWeight: "600", color: "#1F2937", padding: 0 }}
                placeholder="What's this for?"
                placeholderTextColor="#9CA3AF"
                value={narration}
                onChangeText={(t) => setNarration(t.slice(0, 50))}
                maxLength={50}
                returnKeyType="done"
                onFocus={() => setTimeout(() => scrollToY(narrationY.current), 250)}
              />
              <Text style={{ fontSize: 12, color: "#9CA3AF", marginLeft: 8 }}>{narration.length}/50</Text>
            </View>
          </View>

          {/* Save Beneficiary */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginVertical: 16,
              paddingHorizontal: 4,
            }}
          >
            <Text style={{ fontSize: 15, fontWeight: "600", color: "#1F2937" }}>Save as Beneficiary</Text>
            <Switch
              value={saveBeneficiary}
              onValueChange={setSaveBeneficiary}
              trackColor={{ false: "#E5E7EB", true: "#A8E2BA" }}
              thumbColor={saveBeneficiary ? "#07B33B" : "#fff"}
            />
          </View>

          {/* Instant Transfer Banner */}
          <View style={[cardShadow, { backgroundColor: "#fff", borderRadius: 18, padding: 18, flexDirection: "row", alignItems: "center", marginBottom: 10 }]}>
            <View style={{ height: 40, width: 40, borderRadius: 20, backgroundColor: "#FFFBEB", alignItems: "center", justifyContent: "center", marginRight: 14 }}>
              <Ionicons name="flash" size={20} color="#F59E0B" />
            </View>
            <Text style={{ fontSize: 14, fontWeight: "600", color: "#1F2937", flex: 1 }}>
              CHiUBA transfers are instant and free
            </Text>
          </View>

          {/* Recent CHiUBA Recipients */}
          {recentChiuba.length > 0 && (
            <View style={[cardShadow, { backgroundColor: "#fff", borderRadius: 18, padding: 20, marginTop: 8 }]}>
              <Text style={{ fontSize: 16, fontWeight: "700", color: "#1F2937", marginBottom: 14 }}>
                Recent Recipients
              </Text>
              {recentChiuba.map((r, i) => {
                const displayId = r.identifier.startsWith("0") ? r.identifier : `@${r.identifier}`;
                return (
                  <TouchableOpacity
                    key={r.id}
                    activeOpacity={0.7}
                    onPress={() =>
                      selectSuggestion({ name: r.name, rawIdentifier: r.identifier, displayId })
                    }
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      paddingVertical: 13,
                      borderBottomWidth: i < recentChiuba.length - 1 ? 1 : 0,
                      borderBottomColor: "#F3F4F6",
                    }}
                  >
                    <View
                      style={{
                        height: 44,
                        width: 44,
                        borderRadius: 22,
                        backgroundColor: "#EAF9EF",
                        alignItems: "center",
                        justifyContent: "center",
                        marginRight: 14,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "700", color: "#07B33B" }}>
                        {r.name.split(" ").map((n) => n[0]).join("")}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14, fontWeight: "700", color: "#1F2937" }}>{r.name}</Text>
                      <Text style={{ fontSize: 12, color: "#6B7280", marginTop: 1 }}>{displayId}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={17} color="#D1D5DB" />
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </ScrollView>

        {/* Bottom Button */}
        <View style={{ backgroundColor: "#fff", borderTopWidth: 1, borderTopColor: "#F3F4F6", paddingHorizontal: 20, paddingBottom: Platform.OS === "ios" ? 32 : 24, paddingTop: 16 }}>
          <TouchableOpacity
            style={[
              {
                borderRadius: 18,
                paddingVertical: 18,
                alignItems: "center" as const,
                backgroundColor: canReview ? "#07B33B" : "#E5E7EB",
              },
              canReview ? greenButtonShadow : undefined,
            ]}
            onPress={handleReview}
            disabled={!canReview}
            activeOpacity={0.8}
          >
            <Text style={{ fontSize: 17, fontWeight: "700", color: canReview ? "#fff" : "#9CA3AF" }}>
              Review Transfer
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
