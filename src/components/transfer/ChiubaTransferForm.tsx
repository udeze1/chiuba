import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Keyboard,
  LayoutAnimation,
  Platform,
  type TextInputInstance,
  type ScrollViewInstance,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useState, useEffect, useRef } from "react";
import * as Clipboard from "expo-clipboard";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { formatNaira } from "../../data/mockData";
import { useWalletBalance } from "../../hooks/useWalletBalance";
import { useDailyTransferLimit } from "../../hooks/useDailyTransferLimit";
import { apiRequest, ApiError } from "../../lib/apiClient";
import type { RootStackParamList } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing, radius } from "../../theme/spacing";
import { PrimaryButton } from "../forms/PrimaryButton";
import { LabeledInputCard } from "../forms/LabeledInputCard";
import { AmountInputCard } from "../forms/AmountInputCard";
import { RecipientRow } from "./RecipientRow";
import { ResolvedRecipientCard } from "./ResolvedRecipientCard";
import { TransferBalanceCard } from "./TransferBalanceCard";
import { TransferTypeTabs } from "./TransferTypeTabs";
import { initialsOf } from "./initials";

// Consistent gap between distinct fields in the Transfer Details area
// (recipient/account, amount, narration) — not used for the tight coupling
// between a field and its own inline feedback (that stays spacing.xs).
const FIELD_GAP = 18;

const ACCOUNT_NUMBER_LENGTH = 10;

// A CHiUBA-to-CHiUBA transfer only ever resolves by the recipient's real
// account number (POST /wallet/transfer takes recipientAccountNumber, full
// stop — no phone/username lookup exists server-side, and CLAUDE.md records
// that phone-based resolution was deliberately built and then reverted).
// This screen used to invite "phone number or username" and fabricate a
// plausible name for anything 8+ digits long; both the input model and the
// resolution were fake. Real recipients — from actual past transfers —
// come from GET /wallet/recent-recipients, fetched below.
type RecentRecipient = { accountNumber: string; name: string; profileImageUrl: string | null };
type Suggestion = { name: string; accountNumber: string };

function isValidChiubaClipboard(text: string): boolean {
  return /^\d{10}$/.test(text.trim());
}

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList>;
  // Only populated when the user actually navigated to the ChiubaTransfer
  // route with a recipient already picked (Recipients screen, "Repeat
  // Transfer", the recent-recipient shortcut on the Home balance card) —
  // undefined when this form was reached by locally switching tabs, exactly
  // as it would have been undefined navigating here fresh before.
  initialSelectedRecipient?: { name?: string; accountNumber: string };
  onConsumedInitialSelectedRecipient?: () => void;
  // Both omitted when this form is rendered standalone (the dedicated
  // ChiubaTransferScreen, no tab switcher at all); both provided when
  // rendered inside TransferScreen's tabbed host (reached by switching
  // tabs from the Other Bank Transfer screen) — TransferTypeTabs only
  // renders when tab-switching is actually wired in.
  activeTab?: "other-bank" | "chiuba";
  onSwitchTab?: (tab: "other-bank" | "chiuba") => void;
};

// Extracted, byte-for-byte-preserved body of the former standalone
// ChiubaTransferScreen — same state, same effects, same handlers, same
// validation, same API calls. Only the outer SafeAreaView/
// KeyboardAvoidingView/header (owned by whichever screen renders this —
// ChiubaTransferScreen standalone, or TransferScreen's tabbed host) and the
// selectedRecipient plumbing (now props instead of direct route.params
// access, since this form no longer owns its own route) changed — a
// UI-hosting change, not a transfer-logic change.
export function ChiubaTransferForm({ navigation, initialSelectedRecipient, onConsumedInitialSelectedRecipient, activeTab, onSwitchTab }: Props) {
  const { tokens } = useTheme();
  const { balance } = useWalletBalance();
  const dailyLimit = useDailyTransferLimit();
  const [balanceHidden, setBalanceHidden] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [resolvedFromList, setResolvedFromList] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [resolving, setResolving] = useState(false);
  const [amount, setAmount] = useState("");
  const [narration, setNarration] = useState("");
  const [clipboardValue, setClipboardValue] = useState<string | null>(null);
  const [recentRecipients, setRecentRecipients] = useState<RecentRecipient[]>([]);
  const [recentExpanded, setRecentExpanded] = useState(false);

  function toggleRecentExpanded() {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setRecentExpanded((v) => !v);
  }

  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const amountRef = useRef<TextInputInstance>(null);
  const narrationRef = useRef<TextInputInstance>(null);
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

  // Real recipient history — only ever populated once the user has actually
  // completed a CHiUBA-to-CHiUBA transfer (GET /wallet/recent-recipients).
  useEffect(() => {
    apiRequest<{ recipients: RecentRecipient[] }>("/wallet/recent-recipients")
      .then((res) => setRecentRecipients(res.recipients))
      .catch(() => setRecentRecipients([]));
  }, []);

  // Local autocomplete against real past recipients only — no fake
  // directory search. Real-time resolution (below) is what confirms an
  // account actually exists once the full number is typed.
  useEffect(() => {
    if (resolvedFromList) {
      setSuggestions([]);
      return;
    }
    if (!recipient) {
      setSuggestions([]);
      return;
    }
    const q = recipient.toLowerCase();
    setSuggestions(
      recentRecipients
        .filter((r) => r.accountNumber.includes(q) || r.name.toLowerCase().includes(q))
        .slice(0, 5)
        .map((r) => ({ name: r.name, accountNumber: r.accountNumber }))
    );
  }, [recipient, recentRecipients, resolvedFromList]);

  // Real-time resolution against the actual accounts table — fires only
  // once the full account number is entered.
  useEffect(() => {
    if (resolvedFromList) return;
    if (recipient.length !== ACCOUNT_NUMBER_LENGTH) {
      setRecipientName("");
      setResolveError(null);
      setResolving(false);
      return;
    }

    setResolving(true);
    setRecipientName("");
    setResolveError(null);
    let cancelled = false;

    apiRequest<{ accountName: string }>(`/wallet/resolve-recipient?accountNumber=${recipient}`)
      .then((res) => {
        if (cancelled) return;
        setRecipientName(res.accountName);
        setSuggestions([]);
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
  }, [recipient, resolvedFromList]);

  function handleRecipientChange(text: string) {
    const digits = text.replace(/\D/g, "").slice(0, ACCOUNT_NUMBER_LENGTH);
    setResolvedFromList(false);
    setRecipientName("");
    setResolveError(null);
    setClipboardValue(null);
    setRecipient(digits);
  }

  function selectSuggestion(s: Suggestion) {
    setResolvedFromList(true);
    setRecipient(s.accountNumber);
    setRecipientName(s.name);
    setResolveError(null);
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

  // Consumes a recipient picked before this form was reached (Recipients
  // screen, Repeat Transfer, Home's recent-recipient shortcut) — passed in
  // as a prop now instead of read from route.params directly, since this
  // form no longer owns its own route (TransferScreen does).
  useEffect(() => {
    const selected = initialSelectedRecipient;
    if (!selected) return;
    if (selected.name) {
      // A trusted name from a real source (recent recipients) — skip
      // straight to the resolved state, no need to re-fetch.
      selectSuggestion({ name: selected.name, accountNumber: selected.accountNumber });
    } else {
      // No trusted name available (e.g. "Repeat Transfer" only knows the
      // account number from the original transaction) — fill the account
      // number and let the real resolve-recipient lookup confirm who it is.
      handleRecipientChange(selected.accountNumber);
    }
    onConsumedInitialSelectedRecipient?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedRecipient]);

  const canReview = !!recipient && !!recipientName && !!amount && parseFloat(amount) > 0;

  function handleReview() {
    const numAmount = parseFloat(amount.replace(/,/g, ""));
    if (balance != null && numAmount > balance) {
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

  const showSuggestions = suggestions.length > 0 && !recipientName;
  const hasRecipientFeedback = resolving || showSuggestions || !!recipientName || !!resolveError;

  return (
    <>
      <ScrollView
        ref={scrollViewRef}
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 32, paddingHorizontal: spacing.lg, paddingTop: spacing.base }}
      >
        {/* Balance card — collapses entirely while suggestions are open, so the
            suggestion list gets the maximum room above the keyboard. */}
        {!showSuggestions && (
          <TransferBalanceCard balance={balance} hidden={balanceHidden} onToggleHidden={() => setBalanceHidden(!balanceHidden)} />
        )}

        {!showSuggestions && activeTab && onSwitchTab && (
          <TransferTypeTabs
            active={activeTab}
            onPressOtherBank={() => onSwitchTab("other-bank")}
            onPressChiuba={() => onSwitchTab("chiuba")}
          />
        )}

        {/* Recent — the single most recent recipient by default (real
            transfer history only, same recentRecipients state already
            fetched above); tapping its chevron expands the rest of that
            same already-fetched list in place, no extra request. */}
        {!showSuggestions && recentRecipients.length > 0 && (
          <View style={{ marginBottom: spacing.lg }}>
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: spacing.sm }]}>Recent</Text>
            <View
              style={{ backgroundColor: tokens.surface, borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: `${tokens.textSecondary}33` }}
            >
              <RecipientRow
                variant="recent"
                avatarSize={48}
                initials={initialsOf(recentRecipients[0].name)}
                name={recentRecipients[0].name}
                subtitle={recentRecipients[0].accountNumber}
                isLast={!recentExpanded || recentRecipients.length === 1}
                onPress={() => selectSuggestion({ name: recentRecipients[0].name, accountNumber: recentRecipients[0].accountNumber })}
                expanded={recentExpanded}
                onToggleExpand={recentRecipients.length > 1 ? toggleRecentExpanded : undefined}
              />
              {recentExpanded &&
                recentRecipients.slice(1).map((r, i, arr) => (
                  <RecipientRow
                    key={r.accountNumber}
                    variant="recent"
                    avatarSize={48}
                    initials={initialsOf(r.name)}
                    name={r.name}
                    subtitle={r.accountNumber}
                    isLast={i === arr.length - 1}
                    onPress={() => selectSuggestion({ name: r.name, accountNumber: r.accountNumber })}
                  />
                ))}
            </View>
          </View>
        )}

        {/* Clipboard paste suggestion */}
        {clipboardValue && !recipient && (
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

        {/* Recipient Input — tight gap to its own inline feedback below (xs),
            but a full FIELD_GAP down to Amount when nothing renders there. */}
        <View style={{ marginBottom: hasRecipientFeedback ? spacing.xs : FIELD_GAP }}>
          <LabeledInputCard
            label="Chiuba Account Number"
            value={recipient}
            onChangeText={handleRecipientChange}
            placeholder="Enter 10-digit account no."
            keyboardType="number-pad"
            maxLength={ACCOUNT_NUMBER_LENGTH}
            returnKeyType="next"
            onSubmitEditing={() => amountRef.current?.focus()}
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
              Finding recipient...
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
        ) : showSuggestions ? (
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
            {suggestions.map((s, i) => (
              <RecipientRow
                key={i}
                initials={initialsOf(s.name)}
                name={s.name}
                subtitle={s.accountNumber}
                onPress={() => selectSuggestion(s)}
                isLast={i === suggestions.length - 1}
              />
            ))}
          </View>
        ) : recipientName ? (
          <View style={{ marginBottom: FIELD_GAP }}>
            <ResolvedRecipientCard
              initials={initialsOf(recipientName)}
              name={recipientName}
              subtitle={`Chiuba · ${recipient}`}
            />
          </View>
        ) : null}

        {/* Amount — same FIELD_GAP down to whatever comes next (the daily-
            limit caption, or straight to Narration when it's hidden) as the
            Bank/Account Number gap above, instead of the old, much smaller
            6px. */}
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
    </>
  );
}
