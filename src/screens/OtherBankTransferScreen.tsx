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
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useState, useEffect, useRef } from "react";
import * as Clipboard from "expo-clipboard";
import { BankPickerModal } from "../components/BankPickerModal";
import {
  MOCK_ACCOUNT_NAMES,
  NIGERIAN_BANKS,
  USER_BALANCE,
  formatNaira,
  RECENT_RECIPIENTS,
  detectBankFromAccountNumber,
} from "../data/mockData";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";

const cardShadow = {
  shadowColor: "#000",
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 3 },
  elevation: 3,
};

const RANDOM_NAMES = [
  "Adaeze Okonkwo", "Tunde Bakare", "Fatima Bello",
  "Chinedu Igwe", "Blessing Osagie", "Ibrahim Musa",
];

type RecipientSuggestion = {
  id: string;
  name: string;
  bank: string;
  bankCode: string;
  accountNumber: string;
};

function searchRecipients(query: string): RecipientSuggestion[] {
  if (!query) return [];
  const q = query.toLowerCase();
  return RECENT_RECIPIENTS.filter((r) =>
    r.accountNumber.includes(query) ||
    r.name.toLowerCase().includes(q) ||
    r.bank.toLowerCase().includes(q)
  ).map((r) => {
    const bankEntry = NIGERIAN_BANKS.find((b) => b.name === r.bank);
    return {
      id: r.id,
      name: r.name,
      bank: r.bank,
      bankCode: bankEntry?.code ?? "057",
      accountNumber: r.accountNumber,
    };
  }).slice(0, 5);
}

function isValidAccountClipboard(text: string): boolean {
  return /^\d{10}$/.test(text.trim());
}

export function OtherBankTransferScreen({
  navigation,
}: RootStackScreenProps<"OtherBankTransfer">) {
  const { tokens } = useTheme();
  const [balanceHidden, setBalanceHidden] = useState(false);
  const [bankPickerVisible, setBankPickerVisible] = useState(false);
  const [selectedBank, setSelectedBank] = useState<{ code: string; name: string } | null>(null);
  const [manualBankSelected, setManualBankSelected] = useState(false);
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountSuggestions, setAccountSuggestions] = useState<RecipientSuggestion[]>([]);
  const [amount, setAmount] = useState("");
  const [narration, setNarration] = useState("");
  const [saveBeneficiary, setSaveBeneficiary] = useState(false);
  const [resolving, setResolving] = useState(false);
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
        if (text && isValidAccountClipboard(text)) {
          setClipboardValue(text.trim());
        }
      })
      .catch(() => {});
  }, []);

  // Bank auto-detection: fires on every keystroke so bank fills in as user types
  useEffect(() => {
    if (manualBankSelected) return;
    if (!accountNumber) { setSelectedBank(null); return; }

    // Priority 1 — exact match in recent recipients (most accurate)
    if (accountNumber.length === 10) {
      const match = RECENT_RECIPIENTS.find((r) => r.accountNumber === accountNumber);
      if (match) {
        const bankEntry = NIGERIAN_BANKS.find((b) => b.name === match.bank);
        if (bankEntry) { setSelectedBank({ code: bankEntry.code, name: bankEntry.name }); return; }
      }
    }

    // Priority 2 — prefix heuristic (works from the very first digit)
    const detected = detectBankFromAccountNumber(accountNumber);
    setSelectedBank(detected);
  }, [accountNumber, manualBankSelected]);

  // Auto-verify when account number is complete and bank is selected
  useEffect(() => {
    if (accountNumber.length === 10 && selectedBank) {
      setResolving(true);
      setAccountName("");
      setAccountSuggestions([]);
      const timer = setTimeout(() => {
        const name =
          MOCK_ACCOUNT_NAMES[accountNumber] ||
          RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
        setAccountName(name);
        setResolving(false);
        setTimeout(() => amountRef.current?.focus(), 150);
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [accountNumber, selectedBank]);

  function handleAccountNumberChange(text: string) {
    const digits = text.replace(/\D/g, "").slice(0, 10);
    setAccountNumber(digits);
    setAccountName("");
    setClipboardValue(null);

    if (digits.length > 0 && digits.length < 10) {
      setAccountSuggestions(searchRecipients(digits));
    } else {
      setAccountSuggestions([]);
    }
  }

  function selectRecipientSuggestion(s: RecipientSuggestion) {
    setAccountNumber(s.accountNumber);
    setSelectedBank({ code: s.bankCode, name: s.bank });
    setManualBankSelected(false);
    setAccountSuggestions([]);
    setClipboardValue(null);
    // resolution fires via useEffect
  }

  function pasteClipboard() {
    if (!clipboardValue) return;
    handleAccountNumberChange(clipboardValue);
  }

  const canReview =
    !!selectedBank &&
    accountNumber.length === 10 &&
    !!accountName &&
    !!amount &&
    parseFloat(amount) > 0;

  function handleReview() {
    const numAmount = parseFloat(amount.replace(/,/g, ""));
    if (numAmount > USER_BALANCE) {
      Alert.alert("Insufficient Balance", "You don't have enough funds for this transfer.");
      return;
    }
    navigation.navigate("TransferReview", {
      type: "other-bank",
      bankName: selectedBank!.name,
      accountNumber,
      accountName,
      amount: amount.replace(/,/g, ""),
      narration: narration || undefined,
    });
  }

  const showAccountSuggestions = accountSuggestions.length > 0 && !accountName && !resolving;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header */}
        <View style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <TouchableOpacity onPress={() => navigation.goBack()} style={{ height: 44, width: 44, alignItems: "center", justifyContent: "center" }} hitSlop={8}>
              <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
            </TouchableOpacity>
            <Text style={[typography.screenTitle, { fontSize: 19, color: tokens.primaryDark }]}>Bank Transfer</Text>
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
              { shadowColor: tokens.primary, shadowOpacity: 0.3, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
              { backgroundColor: tokens.primary, borderRadius: 20, padding: 20, marginBottom: 24 },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
              <Text style={[typography.body, { fontSize: 14, color: tokens.onPrimary, opacity: 0.8 }]}>
                Available Balance
              </Text>
              <TouchableOpacity onPress={() => setBalanceHidden(!balanceHidden)} hitSlop={8}>
                <Ionicons
                  name={balanceHidden ? "eye-off-outline" : "eye-outline"}
                  size={20}
                  color={tokens.onPrimary}
                  style={{ opacity: 0.7 }}
                />
              </TouchableOpacity>
            </View>
            <Text style={[typography.display, { fontSize: 36, lineHeight: 40, color: tokens.onPrimary, marginTop: 2 }]}>
              {balanceHidden ? "•••••••" : formatNaira(USER_BALANCE)}
            </Text>
            <Text style={[typography.caption, { color: tokens.onPrimary, opacity: 0.6, marginTop: 6 }]}>
              CHiUBA Wallet
            </Text>
          </View>

          <Text style={[typography.sectionTitle, { color: tokens.primaryDark, marginBottom: 14 }]}>
            Transfer Details
          </Text>

          {/* Bank Selector */}
          <TouchableOpacity
            onPress={() => setBankPickerVisible(true)}
            activeOpacity={0.8}
          >
            <View
              style={{
                backgroundColor: tokens.card,
                borderRadius: 18,
                paddingHorizontal: 20,
                paddingVertical: 16,
                marginBottom: 12,
                borderWidth: 1,
                borderColor: tokens.border,
              }}
            >
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 6 }]}>Select Bank</Text>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text
                  style={[typography.sectionTitle, { color: selectedBank ? tokens.textPrimary : tokens.textSecondary }]}
                >
                  {selectedBank ? selectedBank.name : "Choose bank"}
                </Text>
                <Ionicons name="chevron-down" size={20} color={selectedBank ? tokens.primary : tokens.textSecondary} />
              </View>
            </View>
          </TouchableOpacity>

          {/* Clipboard paste suggestion */}
          {clipboardValue && !accountNumber && (
            <TouchableOpacity
              onPress={pasteClipboard}
              activeOpacity={0.75}
              style={{
                backgroundColor: tokens.card,
                borderRadius: 14,
                paddingHorizontal: 16,
                paddingVertical: 11,
                marginBottom: 10,
                flexDirection: "row",
                alignItems: "center",
                borderWidth: 1,
                borderColor: tokens.border,
              }}
            >
              <Text style={[typography.body, { marginRight: 6 }]}>📋</Text>
              <Text style={[typography.secondaryBody, { fontSize: 14, fontWeight: "600", color: tokens.primaryDark, flex: 1 }]}>
                Paste {clipboardValue}
              </Text>
              <Ionicons name="arrow-forward" size={14} color={tokens.primary} />
            </TouchableOpacity>
          )}

          {/* Account Number Input */}
          <View
            style={{
              backgroundColor: tokens.card,
              borderRadius: 18,
              paddingHorizontal: 20,
              paddingVertical: 16,
              marginBottom: showAccountSuggestions ? 2 : 12,
              borderWidth: 1,
              borderColor: tokens.border,
            }}
          >
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 6 }]}>Account Number</Text>
            <TextInput
              style={[typography.screenTitle, { color: tokens.textPrimary, padding: 0, letterSpacing: 0.5 }]}
              placeholder="0000000000"
              placeholderTextColor={tokens.textSecondary}
              value={accountNumber}
              onChangeText={handleAccountNumberChange}
              keyboardType="number-pad"
              maxLength={10}
            />
            {accountNumber.length > 0 && accountNumber.length < 10 && (
              <Text style={[typography.smallLabel, { color: tokens.textSecondary, marginTop: 4 }]}>
                {accountNumber.length}/10 digits
              </Text>
            )}
          </View>

          {/* Live Account Number Search Dropdown */}
          {showAccountSuggestions && (
            <View
              style={[
                cardShadow,
                {
                  backgroundColor: tokens.surface,
                  borderRadius: 18,
                  overflow: "hidden",
                  marginBottom: 12,
                  borderWidth: 1,
                  borderColor: tokens.border,
                },
              ]}
            >
              {accountSuggestions.map((s, i) => (
                <TouchableOpacity
                  key={s.id}
                  onPress={() => selectRecipientSuggestion(s)}
                  activeOpacity={0.7}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingHorizontal: 20,
                    paddingVertical: 13,
                    borderBottomWidth: i < accountSuggestions.length - 1 ? 1 : 0,
                    borderBottomColor: tokens.border,
                  }}
                >
                  <View
                    style={{
                      height: 38,
                      width: 38,
                      borderRadius: 19,
                      backgroundColor: tokens.card,
                      alignItems: "center",
                      justifyContent: "center",
                      marginRight: 12,
                    }}
                  >
                    <Text style={[typography.cardTitle, { fontSize: 12, color: tokens.primary }]}>
                      {s.name.split(" ").map((n) => n[0]).join("")}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.textPrimary }]}>{s.name}</Text>
                    <Text style={[typography.caption, { marginTop: 1, color: tokens.textSecondary }]}>
                      {s.accountNumber} · {s.bank}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={15} color={tokens.primary} />
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Resolving Indicator */}
          {resolving && (
            <View
              style={{
                backgroundColor: tokens.card,
                borderRadius: 18,
                paddingHorizontal: 20,
                paddingVertical: 14,
                marginBottom: 12,
                borderWidth: 1,
                borderColor: tokens.border,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <Ionicons name="hourglass-outline" size={18} color={tokens.primary} />
              <Text style={[typography.secondaryBody, { fontSize: 14, fontWeight: "600", color: tokens.primary, marginLeft: 10 }]}>
                Verifying account...
              </Text>
            </View>
          )}

          {/* Recipient Confirmation Card — compact, inline verified badge */}
          {accountName && !resolving && (
            <View
              style={{
                backgroundColor: tokens.card,
                borderRadius: 18,
                paddingHorizontal: 16,
                paddingVertical: 12,
                marginBottom: 12,
                borderWidth: 1,
                borderColor: tokens.border,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <View
                style={{
                  height: 44,
                  width: 44,
                  borderRadius: 22,
                  backgroundColor: tokens.primary,
                  alignItems: "center",
                  justifyContent: "center",
                  marginRight: 12,
                }}
              >
                <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.onPrimary }]}>
                  {accountName.split(" ").map((n) => n[0]).join("")}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.primaryDark }]}>{accountName}</Text>
                  <Ionicons name="checkmark-circle" size={16} color={tokens.primary} style={{ marginLeft: 5 }} />
                </View>
                <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>
                  {selectedBank?.name}
                </Text>
              </View>
            </View>
          )}

          {/* Amount */}
          <View
            onLayout={(e) => { amountY.current = e.nativeEvent.layout.y; }}
            style={{
              backgroundColor: tokens.card,
              borderRadius: 18,
              paddingHorizontal: 20,
              paddingVertical: 16,
              marginBottom: 12,
              borderWidth: 1,
              borderColor: tokens.border,
            }}
          >
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 6 }]}>Amount</Text>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text style={[typography.display, { fontSize: 24, lineHeight: 29, color: tokens.textSecondary, marginRight: 4 }]}>₦</Text>
              <TextInput
                ref={amountRef}
                style={[typography.display, { flex: 1, fontSize: 32, lineHeight: 38, color: tokens.textPrimary, padding: 0 }]}
                placeholder="0.00"
                placeholderTextColor={tokens.textSecondary}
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
              backgroundColor: tokens.card,
              borderRadius: 18,
              paddingHorizontal: 20,
              paddingVertical: 16,
              marginBottom: 12,
              borderWidth: 1,
              borderColor: tokens.border,
            }}
          >
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 6 }]}>
              Narration <Text style={{ color: tokens.textSecondary }}>(Optional)</Text>
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <TextInput
                ref={narrationRef}
                style={[typography.cardTitle, { flex: 1, fontSize: 17, color: tokens.textPrimary, padding: 0 }]}
                placeholder="What's this for?"
                placeholderTextColor={tokens.textSecondary}
                value={narration}
                onChangeText={(t) => setNarration(t.slice(0, 50))}
                maxLength={50}
                returnKeyType="done"
                onFocus={() => setTimeout(() => scrollToY(narrationY.current), 250)}
              />
              <Text style={[typography.caption, { marginLeft: 8, color: tokens.textSecondary }]}>{narration.length}/50</Text>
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
            <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>Save as Beneficiary</Text>
            <Switch
              value={saveBeneficiary}
              onValueChange={setSaveBeneficiary}
              trackColor={{ false: tokens.disabled, true: tokens.primaryLight }}
              thumbColor={saveBeneficiary ? tokens.primary : "#fff"}
            />
          </View>

          {/* Recent Recipients */}
          {RECENT_RECIPIENTS.length > 0 && (
            <View style={[cardShadow, { backgroundColor: tokens.surface, borderRadius: 18, padding: 20, marginTop: 4 }]}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
                <Text style={[typography.cardTitle, { fontSize: 16, color: tokens.textPrimary }]}>Recent Recipients</Text>
                <Text style={[typography.label, { color: tokens.primary }]}>See All</Text>
              </View>
              {RECENT_RECIPIENTS.map((r, i) => {
                const bankEntry = NIGERIAN_BANKS.find((b) => b.name === r.bank);
                return (
                  <TouchableOpacity
                    key={r.id}
                    activeOpacity={0.7}
                    onPress={() =>
                      selectRecipientSuggestion({
                        id: r.id,
                        name: r.name,
                        bank: r.bank,
                        bankCode: bankEntry?.code ?? "057",
                        accountNumber: r.accountNumber,
                      })
                    }
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      paddingVertical: 13,
                      borderBottomWidth: i < RECENT_RECIPIENTS.length - 1 ? 1 : 0,
                      borderBottomColor: tokens.border,
                    }}
                  >
                    <View
                      style={{
                        height: 44,
                        width: 44,
                        borderRadius: 22,
                        backgroundColor: tokens.card,
                        alignItems: "center",
                        justifyContent: "center",
                        marginRight: 14,
                      }}
                    >
                      <Text style={[typography.cardTitle, { fontSize: 12, color: tokens.primary }]}>
                        {r.name.split(" ").map((n) => n[0]).join("")}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.textPrimary }]}>{r.name}</Text>
                      <Text style={[typography.caption, { marginTop: 1, color: tokens.textSecondary }]}>{r.bank}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={17} color={tokens.textSecondary} />
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </ScrollView>

        {/* Bottom Button */}
        <View
          style={{
            backgroundColor: tokens.surface,
            borderTopWidth: 1,
            borderTopColor: tokens.border,
            paddingHorizontal: 20,
            paddingBottom: Platform.OS === "ios" ? 32 : 24,
            paddingTop: 16,
          }}
        >
          <TouchableOpacity
            style={[
              {
                borderRadius: 18,
                paddingVertical: 18,
                alignItems: "center" as const,
                backgroundColor: canReview ? tokens.primary : tokens.disabled,
              },
              canReview ? { shadowColor: tokens.primary, shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 } : undefined,
            ]}
            onPress={handleReview}
            disabled={!canReview}
            activeOpacity={0.8}
          >
            <Text style={[typography.button, { fontSize: 17, color: canReview ? tokens.onPrimary : tokens.textSecondary }]}>
              Review Transfer
            </Text>
          </TouchableOpacity>
        </View>

        <BankPickerModal
          visible={bankPickerVisible}
          onClose={() => setBankPickerVisible(false)}
          onSelect={(bank) => {
            setSelectedBank(bank);
            setManualBankSelected(true);
            setBankPickerVisible(false);
          }}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
