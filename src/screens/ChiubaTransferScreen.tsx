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
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { spacing, radius, shadows } from "../theme/spacing";
import { PrimaryButton } from "../components/forms/PrimaryButton";
import { LabeledInputCard } from "../components/forms/LabeledInputCard";
import { AmountInputCard } from "../components/forms/AmountInputCard";
import { RecipientRow } from "../components/transfer/RecipientRow";
import { ResolvedRecipientCard } from "../components/transfer/ResolvedRecipientCard";
import { initialsOf } from "../components/transfer/initials";

const RANDOM_NAMES = [
  "Adaeze Okonkwo", "Tunde Bakare", "Fatima Bello",
  "Chinedu Igwe", "Blessing Osagie", "Ibrahim Musa",
];

// Consistent gap between distinct fields in the Transfer Details area
// (recipient/account, amount, narration) — not used for the tight coupling
// between a field and its own inline feedback (that stays spacing.xs).
const FIELD_GAP = 18;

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
  route,
}: RootStackScreenProps<"ChiubaTransfer">) {
  const { tokens } = useTheme();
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

  // Consumes a recipient picked on the Recipients screen. navigate() back to
  // this already-mounted screen merges the param in; clear it right after so
  // re-focusing this screen later doesn't replay the same selection.
  useEffect(() => {
    const selected = route.params?.selectedRecipient;
    if (!selected) return;
    const displayId = selected.identifier.startsWith("0") ? selected.identifier : `@${selected.identifier}`;
    selectSuggestion({ name: selected.name, rawIdentifier: selected.identifier, displayId });
    navigation.setParams({ selectedRecipient: undefined });
  }, [route.params?.selectedRecipient]);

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
  const hasRecipientFeedback = resolving || showSuggestions || !!recipientName;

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
            <Text style={[typography.screenTitle, { fontSize: 19, color: tokens.primaryDark }]}>Send to CHiUBA</Text>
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
          {!showSuggestions && (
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
          {clipboardValue && !recipient && (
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

          {/* Recipient Input — tight gap to its own inline feedback below (xs),
              but a full FIELD_GAP down to Amount when nothing renders there. */}
          <View style={{ marginBottom: hasRecipientFeedback ? spacing.xs : FIELD_GAP }}>
            <LabeledInputCard
              label="Phone Number or Username"
              value={recipient}
              onChangeText={handleRecipientChange}
              placeholder="e.g. 08012345678 or @username"
              keyboardType="phone-pad"
              autoCapitalize="none"
              returnKeyType="next"
              onSubmitEditing={() => amountRef.current?.focus()}
            />
          </View>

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
                Finding recipient...
              </Text>
            </View>
          ) : showSuggestions ? (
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
              {suggestions.map((s, i) => (
                <RecipientRow
                  key={i}
                  initials={initialsOf(s.name)}
                  name={s.name}
                  subtitle={s.displayId}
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
                subtitle={`CHiUBA · ${recipient}`}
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

          {/* Instant Transfer Banner */}
          <View
            style={[
              shadows.card,
              { backgroundColor: tokens.surface, borderRadius: radius.lg, padding: spacing.base, flexDirection: "row", alignItems: "center", marginBottom: spacing.base },
            ]}
          >
            <View style={{ height: 40, width: 40, borderRadius: 20, backgroundColor: tokens.card, alignItems: "center", justifyContent: "center", marginRight: spacing.md }}>
              <Ionicons name="flash" size={20} color={tokens.warning} />
            </View>
            <Text style={[typography.secondaryBody, { fontSize: 14, fontWeight: "600", color: tokens.textPrimary, flex: 1 }]}>
              CHiUBA transfers are instant and free
            </Text>
          </View>

          {/* Recent Recipients — convenience shortcut at the bottom, out of the transfer flow */}
          {recentChiuba.length > 0 && (
            <View
              style={[
                shadows.card,
                { backgroundColor: tokens.surface, borderRadius: radius.lg, padding: spacing.base },
              ]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.sm }}>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>Recent Recipients</Text>
                <TouchableOpacity onPress={() => navigation.navigate("Recipients", { type: "chiuba" })} hitSlop={8}>
                  <Text style={[typography.label, { color: tokens.primary }]}>See all</Text>
                </TouchableOpacity>
              </View>
              {recentChiuba.map((r, i) => {
                const displayId = r.identifier.startsWith("0") ? r.identifier : `@${r.identifier}`;
                return (
                  <RecipientRow
                    key={r.id}
                    avatarSize={48}
                    initials={initialsOf(r.name)}
                    name={r.name}
                    subtitle={displayId}
                    isLast={i === recentChiuba.length - 1}
                    onPress={() => selectSuggestion({ name: r.name, rawIdentifier: r.identifier, displayId })}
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
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
