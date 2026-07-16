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
import { spacing, radius, shadows } from "../theme/spacing";
import { PrimaryButton } from "../components/forms/PrimaryButton";
import { LabeledInputCard } from "../components/forms/LabeledInputCard";
import { AmountInputCard } from "../components/forms/AmountInputCard";
import { RecipientRow } from "../components/transfer/RecipientRow";
import { ResolvedRecipientCard } from "../components/transfer/ResolvedRecipientCard";
import { DetectedBankRow } from "../components/transfer/DetectedBankRow";
import { initialsOf } from "../components/transfer/initials";

const RANDOM_NAMES = [
  "Adaeze Okonkwo", "Tunde Bakare", "Fatima Bello",
  "Chinedu Igwe", "Blessing Osagie", "Ibrahim Musa",
];

// Consistent gap between distinct fields in the Transfer Details area
// (account number, amount, narration) — not used for the tight coupling
// between a field and its own inline feedback (that stays spacing.xs).
const FIELD_GAP = 18;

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
  route,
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

  // Consumes a recipient picked on the Recipients screen. navigate() back to
  // this already-mounted screen merges the param in; clear it right after so
  // re-focusing this screen later doesn't replay the same selection.
  useEffect(() => {
    const selected = route.params?.selectedRecipient;
    if (!selected) return;
    const bankEntry = NIGERIAN_BANKS.find((b) => b.name === selected.bank);
    selectRecipientSuggestion({
      id: selected.accountNumber,
      name: selected.name,
      bank: selected.bank,
      bankCode: bankEntry?.code ?? "057",
      accountNumber: selected.accountNumber,
    });
    navigation.setParams({ selectedRecipient: undefined });
  }, [route.params?.selectedRecipient]);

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
      bankCode: selectedBank!.code,
      accountNumber,
      accountName,
      amount: amount.replace(/,/g, ""),
      narration: narration || undefined,
    });
  }

  const showAccountSuggestions = accountSuggestions.length > 0 && !accountName && !resolving;
  // Mirrors DetectedBankRow's own visibility rule so the spacing above it
  // matches exactly what will render.
  const bankRowVisible = !!selectedBank || accountNumber.length >= 3;
  const hasAccountInputTail = bankRowVisible || resolving || showAccountSuggestions || !!accountName;
  const hasBankRowTail = resolving || showAccountSuggestions || !!accountName;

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
          contentContainerStyle={{ paddingBottom: 32, paddingHorizontal: spacing.lg, paddingTop: spacing.base }}
        >
          {/* Balance card — collapses entirely while suggestions are open, so the
              suggestion list gets the maximum room above the keyboard. */}
          {!showAccountSuggestions && (
            <View
              style={{
                backgroundColor: tokens.primary,
                borderRadius: radius.lg,
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.md,
                marginBottom: spacing.md,
                shadowColor: tokens.primary,
                shadowOpacity: 0.3,
                shadowRadius: 16,
                shadowOffset: { width: 0, height: 6 },
                elevation: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 2 }}>
                <Text style={[typography.body, { fontSize: 13, color: tokens.onPrimary, opacity: 0.8 }]}>
                  Available Balance
                </Text>
                <TouchableOpacity onPress={() => setBalanceHidden(!balanceHidden)} hitSlop={8}>
                  <Ionicons
                    name={balanceHidden ? "eye-off-outline" : "eye-outline"}
                    size={18}
                    color={tokens.onPrimary}
                    style={{ opacity: 0.7 }}
                  />
                </TouchableOpacity>
              </View>
              <Text style={[typography.display, { fontSize: 28, lineHeight: 33, color: tokens.onPrimary, marginTop: 2 }]}>
                {balanceHidden ? "•••••••" : formatNaira(USER_BALANCE)}
              </Text>
            </View>
          )}

          <Text style={[typography.sectionTitle, { color: tokens.primaryDark, marginBottom: spacing.sm }]}>
            Transfer Details
          </Text>

          {/* Clipboard paste suggestion */}
          {clipboardValue && !accountNumber && (
            <TouchableOpacity
              onPress={pasteClipboard}
              activeOpacity={0.75}
              style={{
                backgroundColor: tokens.card,
                borderRadius: radius.md,
                paddingHorizontal: spacing.base,
                paddingVertical: spacing.sm + 2,
                marginBottom: spacing.sm,
                flexDirection: "row",
                alignItems: "center",
                borderWidth: 1,
                borderColor: tokens.border,
              }}
            >
              <Text style={[typography.body, { marginRight: 6 }]}>📋</Text>
              <Text style={[typography.secondaryBody, { fontSize: 13, fontWeight: "600", color: tokens.primaryDark, flex: 1 }]}>
                Paste {clipboardValue}
              </Text>
              <Ionicons name="arrow-forward" size={14} color={tokens.primary} />
            </TouchableOpacity>
          )}

          {/* Account Number Input — now the primary first field. Tight gap to
              its own inline feedback below (xs), full FIELD_GAP down to
              Amount when nothing renders there. */}
          <View style={{ marginBottom: hasAccountInputTail ? spacing.xs : FIELD_GAP }}>
            <LabeledInputCard
              label="Account Number"
              value={accountNumber}
              onChangeText={handleAccountNumberChange}
              placeholder="0000000000"
              keyboardType="number-pad"
              maxLength={10}
              helperText={accountNumber.length > 0 && accountNumber.length < 10 ? `${accountNumber.length}/10` : undefined}
            />
          </View>

          {/* Inline bank auto-detection — replaces the old "Choose Bank" gate.
              Only takes up space (and a gap) when it actually renders. */}
          {bankRowVisible && (
            <View style={{ marginBottom: hasBankRowTail ? spacing.xs : FIELD_GAP }}>
              <DetectedBankRow
                selectedBank={selectedBank}
                accountNumberLength={accountNumber.length}
                onPressChange={() => setBankPickerVisible(true)}
              />
            </View>
          )}

          {/* Below the input: exactly one of — resolving / suggestions / resolved / recent */}
          {resolving ? (
            <View
              style={{
                backgroundColor: tokens.card,
                borderRadius: radius.md,
                paddingHorizontal: spacing.base,
                paddingVertical: spacing.md,
                marginBottom: FIELD_GAP,
                borderWidth: 1,
                borderColor: tokens.border,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <Ionicons name="hourglass-outline" size={18} color={tokens.primary} />
              <Text style={[typography.secondaryBody, { fontSize: 13, fontWeight: "600", color: tokens.primary, marginLeft: spacing.sm }]}>
                Verifying account...
              </Text>
            </View>
          ) : showAccountSuggestions ? (
            <View
              style={[
                shadows.card,
                {
                  backgroundColor: tokens.surface,
                  borderRadius: radius.md,
                  overflow: "hidden",
                  marginBottom: FIELD_GAP,
                  borderWidth: 1,
                  borderColor: tokens.border,
                },
              ]}
            >
              {accountSuggestions.map((s, i) => (
                <RecipientRow
                  key={s.id}
                  initials={initialsOf(s.name)}
                  name={s.name}
                  subtitle={`${s.accountNumber} · ${s.bank}`}
                  onPress={() => selectRecipientSuggestion(s)}
                  isLast={i === accountSuggestions.length - 1}
                />
              ))}
            </View>
          ) : accountName ? (
            <View style={{ marginBottom: FIELD_GAP }}>
              <ResolvedRecipientCard
                initials={initialsOf(accountName)}
                name={accountName}
                subtitle={selectedBank?.name ?? ""}
              />
            </View>
          ) : null}

          {/* Amount */}
          <View style={{ marginBottom: FIELD_GAP }}>
            <AmountInputCard
              value={amount}
              onChangeText={setAmount}
              inputRef={amountRef}
              onFocus={() => setTimeout(() => scrollToY(amountY.current), 250)}
              onSubmitEditing={() => narrationRef.current?.focus()}
              onLayout={(e) => { amountY.current = e.nativeEvent.layout.y; }}
            />
          </View>

          {/* Narration */}
          <View style={{ marginBottom: spacing.sm }}>
            <LabeledInputCard
              label="Narration (Optional)"
              value={narration}
              onChangeText={(t) => setNarration(t.slice(0, 50))}
              placeholder="What's this for?"
              maxLength={50}
              returnKeyType="done"
              helperText={`${narration.length}/50`}
              inputRef={narrationRef}
              onFocus={() => setTimeout(() => scrollToY(narrationY.current), 250)}
              onLayout={(e) => { narrationY.current = e.nativeEvent.layout.y; }}
            />
          </View>

          {/* Save Beneficiary — whole row toggles; Switch itself ignores touches
              (pointerEvents="none") so tapping it doesn't double-fire the toggle. */}
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => setSaveBeneficiary((v) => !v)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginVertical: spacing.md,
              paddingHorizontal: 4,
              paddingVertical: spacing.xs,
            }}
          >
            <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>Save as Beneficiary</Text>
            <Switch
              value={saveBeneficiary}
              onValueChange={setSaveBeneficiary}
              trackColor={{ false: tokens.disabled, true: tokens.primaryLight }}
              thumbColor={saveBeneficiary ? tokens.primary : "#fff"}
              pointerEvents="none"
            />
          </TouchableOpacity>

          {/* Recent Recipients — convenience shortcut at the bottom, out of the transfer flow */}
          {RECENT_RECIPIENTS.length > 0 && (
            <View
              style={[
                shadows.card,
                { backgroundColor: tokens.surface, borderRadius: radius.lg, padding: spacing.base, marginTop: spacing.base },
              ]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.sm }}>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>Recent Recipients</Text>
                <TouchableOpacity onPress={() => navigation.navigate("Recipients", { type: "other-bank" })} hitSlop={8}>
                  <Text style={[typography.label, { color: tokens.primary }]}>See all</Text>
                </TouchableOpacity>
              </View>
              {RECENT_RECIPIENTS.map((r, i) => {
                const bankEntry = NIGERIAN_BANKS.find((b) => b.name === r.bank);
                return (
                  <RecipientRow
                    key={r.id}
                    avatarSize={48}
                    initials={initialsOf(r.name)}
                    name={r.name}
                    subtitle={r.bank}
                    isLast={i === RECENT_RECIPIENTS.length - 1}
                    onPress={() =>
                      selectRecipientSuggestion({
                        id: r.id,
                        name: r.name,
                        bank: r.bank,
                        bankCode: bankEntry?.code ?? "057",
                        accountNumber: r.accountNumber,
                      })
                    }
                  />
                );
              })}
            </View>
          )}
        </ScrollView>

        {/* Bottom Button — extra horizontal inset so the pill floats above
            the edge rather than stretching full-bleed */}
        <View style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border, paddingHorizontal: spacing.xl, paddingBottom: Platform.OS === "ios" ? 32 : 24, paddingTop: spacing.md }}>
          <PrimaryButton label="Review Transfer" size="full" disabled={!canReview} onPress={handleReview} />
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
