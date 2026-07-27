import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Alert,
  LayoutAnimation,
  UIManager,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useState, useEffect, useRef } from "react";
import * as Clipboard from "expo-clipboard";
import { BankPickerModal } from "../components/BankPickerModal";
import {
  NIGERIAN_BANKS,
  formatNaira,
  detectBankFromAccountNumber,
} from "../data/mockData";
import { useWalletBalance } from "../hooks/useWalletBalance";
import { useDailyTransferLimit } from "../hooks/useDailyTransferLimit";
import { apiRequest, ApiError } from "../lib/apiClient";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { spacing, radius } from "../theme/spacing";
import { PrimaryButton } from "../components/forms/PrimaryButton";
import { LabeledInputCard } from "../components/forms/LabeledInputCard";
import { AmountInputCard } from "../components/forms/AmountInputCard";
import { RecipientRow } from "../components/transfer/RecipientRow";
import { ResolvedRecipientCard } from "../components/transfer/ResolvedRecipientCard";
import { DetectedBankRow } from "../components/transfer/DetectedBankRow";
import { TransferBalanceCard } from "../components/transfer/TransferBalanceCard";
import { TransferTypeTabs } from "../components/transfer/TransferTypeTabs";
import { initialsOf } from "../components/transfer/initials";

// Android's old architecture needs this opt-in for LayoutAnimation to
// animate view insertion/removal (iOS and the New Architecture already
// support it) — guarded since setLayoutAnimationEnabledExperimental only
// exists on the legacy bridge.
if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

// Consistent gap between distinct fields in the Transfer Details area
// (account number, amount, narration) — not used for the tight coupling
// between a field and its own inline feedback (that stays spacing.xs).
const FIELD_GAP = 18;

type ExternalRecipient = { bankCode: string; accountNumber: string; accountName: string };
type RecipientSuggestion = {
  id: string;
  name: string;
  bank: string;
  bankCode: string;
  accountNumber: string;
};

function bankNameFor(code: string): string {
  return NIGERIAN_BANKS.find((b) => b.code === code)?.name ?? code;
}

function searchRecipients(query: string, recent: ExternalRecipient[]): RecipientSuggestion[] {
  if (!query) return [];
  const q = query.toLowerCase();
  return recent
    .filter((r) => r.accountNumber.includes(query) || r.accountName.toLowerCase().includes(q))
    .map((r) => ({
      id: `${r.bankCode}-${r.accountNumber}`,
      name: r.accountName,
      bank: bankNameFor(r.bankCode),
      bankCode: r.bankCode,
      accountNumber: r.accountNumber,
    }))
    .slice(0, 5);
}

function isValidAccountClipboard(text: string): boolean {
  return /^\d{10}$/.test(text.trim());
}

export function OtherBankTransferScreen({
  navigation,
  route,
}: RootStackScreenProps<"OtherBankTransfer">) {
  const { tokens } = useTheme();
  const { balance } = useWalletBalance();
  const dailyLimit = useDailyTransferLimit();
  const [balanceHidden, setBalanceHidden] = useState(false);
  const [bankPickerVisible, setBankPickerVisible] = useState(false);
  const [selectedBank, setSelectedBank] = useState<{ code: string; name: string } | null>(null);
  const [manualBankSelected, setManualBankSelected] = useState(false);
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountSuggestions, setAccountSuggestions] = useState<RecipientSuggestion[]>([]);
  const [amount, setAmount] = useState("");
  const [narration, setNarration] = useState("");
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [clipboardValue, setClipboardValue] = useState<string | null>(null);
  const [recentExternalRecipients, setRecentExternalRecipients] = useState<ExternalRecipient[]>([]);
  const [recentExpanded, setRecentExpanded] = useState(false);

  function toggleRecentExpanded() {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setRecentExpanded((v) => !v);
  }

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

  // Real withdrawal history — only ever populated once the user has actually
  // completed an external bank withdrawal (GET /wallet/recent-external-recipients).
  useEffect(() => {
    apiRequest<{ recipients: ExternalRecipient[] }>("/wallet/recent-external-recipients")
      .then((res) => setRecentExternalRecipients(res.recipients))
      .catch(() => setRecentExternalRecipients([]));
  }, []);

  // Bank auto-detection: fires on every keystroke so bank fills in as user types
  useEffect(() => {
    if (manualBankSelected) return;
    if (!accountNumber) { setSelectedBank(null); return; }

    // Priority 1 — exact match in real past withdrawal history (most accurate)
    if (accountNumber.length === 10) {
      const match = recentExternalRecipients.find((r) => r.accountNumber === accountNumber);
      if (match) {
        setSelectedBank({ code: match.bankCode, name: bankNameFor(match.bankCode) });
        return;
      }
    }

    // Priority 2 — prefix heuristic (works from the very first digit) — a
    // best-guess UI convenience only; the real bank/name-enquiry check
    // below is always what actually confirms the account, never this guess.
    const detected = detectBankFromAccountNumber(accountNumber);
    setSelectedBank(detected);
  }, [accountNumber, manualBankSelected, recentExternalRecipients]);

  // Real-time name-enquiry against the actual payment provider — fires only
  // once the account number is complete and a bank is selected.
  useEffect(() => {
    if (accountNumber.length !== 10 || !selectedBank) return;
    setResolving(true);
    setAccountName("");
    setResolveError(null);
    setAccountSuggestions([]);
    let cancelled = false;

    apiRequest<{ accountName: string }>(
      `/wallet/resolve-bank-account?bankCode=${selectedBank.code}&accountNumber=${accountNumber}`
    )
      .then((res) => {
        if (cancelled) return;
        setAccountName(res.accountName);
        setTimeout(() => amountRef.current?.focus(), 150);
      })
      .catch((err) => {
        if (cancelled) return;
        setResolveError(err instanceof ApiError ? err.message : "Couldn't verify this account.");
      })
      .finally(() => {
        if (!cancelled) setResolving(false);
      });

    return () => {
      cancelled = true;
    };
  }, [accountNumber, selectedBank]);

  function handleAccountNumberChange(text: string) {
    const digits = text.replace(/\D/g, "").slice(0, 10);
    setAccountNumber(digits);
    setAccountName("");
    setResolveError(null);
    setClipboardValue(null);

    if (digits.length > 0 && digits.length < 10) {
      setAccountSuggestions(searchRecipients(digits, recentExternalRecipients));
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

  function selectExternalRecipient(r: ExternalRecipient) {
    selectRecipientSuggestion({
      id: `${r.bankCode}-${r.accountNumber}`,
      name: r.accountName,
      bank: bankNameFor(r.bankCode),
      bankCode: r.bankCode,
      accountNumber: r.accountNumber,
    });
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
    if (balance != null && numAmount > balance) {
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
  const hasAccountInputTail = resolving || showAccountSuggestions || !!accountName || !!resolveError;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header */}
        <View style={{ backgroundColor: tokens.background, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <TouchableOpacity onPress={() => navigation.goBack()} style={{ height: 44, width: 44, alignItems: "center", justifyContent: "center", marginLeft: -10 }} hitSlop={8}>
              <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
            </TouchableOpacity>
            <Text style={[typography.screenTitle, { fontSize: 24, fontWeight: "700", color: tokens.primaryDark, marginLeft: spacing.sm }]}>Other Bank Transfer</Text>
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
            <TransferBalanceCard balance={balance} hidden={balanceHidden} onToggleHidden={() => setBalanceHidden(!balanceHidden)} />
          )}

          {!showAccountSuggestions && (
            <TransferTypeTabs
              active="other-bank"
              onPressOtherBank={() => {}}
              onPressChiuba={() => navigation.replace("ChiubaTransfer", {})}
            />
          )}

          {/* Recent — the single most recent external withdrawal recipient
              by default (real history only, same recentExternalRecipients
              state already fetched above); tapping its chevron expands the
              rest of that same already-fetched list in place, no extra
              request. */}
          {!showAccountSuggestions && recentExternalRecipients.length > 0 && (
            <View style={{ marginBottom: spacing.lg }}>
              <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: spacing.sm }]}>Recent</Text>
              <View
                style={{ backgroundColor: tokens.surface, borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: `${tokens.textSecondary}33` }}
              >
                <RecipientRow
                  variant="recent"
                  avatarSize={48}
                  initials={initialsOf(recentExternalRecipients[0].accountName)}
                  name={recentExternalRecipients[0].accountName}
                  subtitle={`${recentExternalRecipients[0].accountNumber} · ${bankNameFor(recentExternalRecipients[0].bankCode)}`}
                  isLast={!recentExpanded || recentExternalRecipients.length === 1}
                  onPress={() => selectExternalRecipient(recentExternalRecipients[0])}
                  expanded={recentExpanded}
                  onToggleExpand={recentExternalRecipients.length > 1 ? toggleRecentExpanded : undefined}
                />
                {recentExpanded &&
                  recentExternalRecipients.slice(1).map((r, i, arr) => (
                    <RecipientRow
                      key={`${r.bankCode}-${r.accountNumber}`}
                      variant="recent"
                      avatarSize={48}
                      initials={initialsOf(r.accountName)}
                      name={r.accountName}
                      subtitle={`${r.accountNumber} · ${bankNameFor(r.bankCode)}`}
                      isLast={i === arr.length - 1}
                      onPress={() => selectExternalRecipient(r)}
                    />
                  ))}
              </View>
            </View>
          )}

          {/* Clipboard paste suggestion */}
          {clipboardValue && !accountNumber && (
            <TouchableOpacity
              onPress={pasteClipboard}
              activeOpacity={0.75}
              style={{
                backgroundColor: tokens.surface,
                borderRadius: radius.md,
                paddingHorizontal: spacing.base,
                paddingVertical: spacing.sm + 2,
                marginBottom: spacing.sm,
                flexDirection: "row",
                alignItems: "center",
                borderWidth: 1,
                borderColor: `${tokens.textSecondary}33`,
              }}
            >
              <Text style={[typography.body, { marginRight: 6 }]}>📋</Text>
              <Text style={[typography.secondaryBody, { fontSize: 13, fontWeight: "600", color: tokens.primaryDark, flex: 1 }]}>
                Paste {clipboardValue}
              </Text>
              <Ionicons name="arrow-forward" size={14} color={tokens.primary} />
            </TouchableOpacity>
          )}

          {/* Bank picker — now the primary first field, matching the
              redesign's field order. Same selectedBank state, same
              BankPickerModal, same auto-detect effect — only the trigger's
              visibility (alwaysVisible) and position changed. */}
          <View style={{ marginBottom: FIELD_GAP }}>
            <DetectedBankRow
              selectedBank={selectedBank}
              accountNumberLength={accountNumber.length}
              onPressChange={() => setBankPickerVisible(true)}
              alwaysVisible
            />
          </View>

          {/* Account Number Input. Tight gap to its own inline feedback
              below (xs), full FIELD_GAP down to Amount when nothing
              renders there. */}
          <View style={{ marginBottom: hasAccountInputTail ? spacing.xs : FIELD_GAP }}>
            <LabeledInputCard
              label="Account Number"
              value={accountNumber}
              onChangeText={handleAccountNumberChange}
              placeholder="Enter 10-digit account no."
              keyboardType="number-pad"
              maxLength={10}
            />
          </View>

          {/* Below the input: exactly one of — resolving / error / suggestions / resolved */}
          {resolving ? (
            <View
              style={{
                backgroundColor: tokens.surface,
                borderRadius: radius.md,
                paddingHorizontal: spacing.base,
                paddingVertical: spacing.md,
                marginBottom: FIELD_GAP,
                borderWidth: 1,
                borderColor: `${tokens.textSecondary}33`,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <Ionicons name="hourglass-outline" size={18} color={tokens.primary} />
              <Text style={[typography.secondaryBody, { fontSize: 13, fontWeight: "600", color: tokens.primary, marginLeft: spacing.sm }]}>
                Verifying account...
              </Text>
            </View>
          ) : resolveError ? (
            <View
              style={{
                backgroundColor: tokens.surface,
                borderRadius: radius.md,
                paddingHorizontal: spacing.base,
                paddingVertical: spacing.md,
                marginBottom: FIELD_GAP,
                borderWidth: 1,
                borderColor: `${tokens.error}66`,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <Ionicons name="close-circle-outline" size={18} color={tokens.error} />
              <Text style={[typography.secondaryBody, { fontSize: 13, fontWeight: "600", color: tokens.error, marginLeft: spacing.sm, flex: 1 }]}>
                {resolveError}
              </Text>
            </View>
          ) : showAccountSuggestions ? (
            <View
              style={{
                backgroundColor: tokens.surface,
                borderRadius: radius.md,
                overflow: "hidden",
                marginBottom: FIELD_GAP,
                borderWidth: 1,
                borderColor: `${tokens.textSecondary}33`,
              }}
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
          <View style={{ marginBottom: 6 }}>
            <AmountInputCard
              value={amount}
              onChangeText={setAmount}
              inputRef={amountRef}
              onFocus={() => setTimeout(() => scrollToY(amountY.current), 250)}
              onSubmitEditing={() => narrationRef.current?.focus()}
              onLayout={(e) => { amountY.current = e.nativeEvent.layout.y; }}
            />
          </View>

          {/* Real per-tier daily cap (backend/src/lib/rules.ts's CBN_LIMITS)
              — there is no separate per-transaction maximum in the rule
              engine, so "Maximum Transaction Amount" (the mockups' label)
              is bound to the same real, live per-tier figure the old
              "Daily Transfer Limit" caption showed — only the caption text
              changed, not what value backs it. */}
          {dailyLimit != null && (
            <Text style={[typography.secondaryBody, { fontSize: 14, color: tokens.textSecondary, marginBottom: FIELD_GAP }]}>
              Maximum Transaction Amount: {formatNaira(dailyLimit)}
            </Text>
          )}

          {/* Narration */}
          <View style={{ marginBottom: spacing.sm }}>
            <LabeledInputCard
              label="Narration (Optional)"
              value={narration}
              onChangeText={(t) => setNarration(t.slice(0, 50))}
              placeholder="Narration (optional)"
              maxLength={50}
              returnKeyType="done"
              inputRef={narrationRef}
              onFocus={() => setTimeout(() => scrollToY(narrationY.current), 250)}
              onLayout={(e) => { narrationY.current = e.nativeEvent.layout.y; }}
            />
          </View>
        </ScrollView>

        {/* Bottom Button — extra horizontal inset so the pill floats above
            the edge rather than stretching full-bleed */}
        <View style={{ backgroundColor: tokens.background, paddingHorizontal: spacing.xl, paddingBottom: Platform.OS === "ios" ? 32 : 24, paddingTop: spacing.md }}>
          <PrimaryButton label="Proceed" size="full" disabled={!canReview} onPress={handleReview} />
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
