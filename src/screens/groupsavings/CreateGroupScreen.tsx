import { useState, useRef, useMemo, type ReactNode } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
  Platform,
  PanResponder,
  type LayoutChangeEvent,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import DateTimePicker from "@react-native-community/datetimepicker";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { radius } from "../../theme/spacing";
import { apiRequest, ApiError } from "../../lib/apiClient";

const AMOUNT_PRESETS = [5000, 10000, 20000];
const MIN_MEMBERS = 5;
const MAX_MEMBERS = 20;
// Mirrors backend/src/config/groupSavingsConfig.ts's MIN_GROUP_CONTRIBUTION —
// the backend is the real enforcement point; this only keeps the button's
// enabled state (and the helper text below) from silently disagreeing with it.
const MIN_CONTRIBUTION_AMOUNT = 500;

type Frequency = "daily" | "weekly" | "biweekly" | "monthly";
const FREQUENCY_OPTIONS: { value: Frequency; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Bi-Weekly" },
  { value: "monthly", label: "Monthly" },
];

function frequencyAdverb(frequency: Frequency): string {
  switch (frequency) {
    case "daily": return "Daily";
    case "weekly": return "Weekly";
    case "biweekly": return "Bi-Weekly";
    case "monthly": return "Monthly";
  }
}

function SectionLabel({ children, tokens }: { children: string; tokens: ThemeTokens }) {
  return <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 16 }]}>{children}</Text>;
}

function FieldLabel({ children, tokens }: { children: ReactNode; tokens: ThemeTokens }) {
  return <Text style={[typography.body, { color: tokens.textSecondary, marginBottom: 8 }]}>{children}</Text>;
}

function HelperText({ children, tokens }: { children: string; tokens: ThemeTokens }) {
  return <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 6, marginBottom: 20 }]}>{children}</Text>;
}

function Divider({ tokens }: { tokens: ThemeTokens }) {
  return <View style={{ height: 1, backgroundColor: tokens.border, marginVertical: 24 }} />;
}

// Custom slider — no new native dependency. A draggable thumb over a
// green-filled track, min/max clamped to exactly what the backend enforces
// (groups_valid_member_range: 5-20) so no client value can ever violate it.
function GroupSizeSlider({ value, onChange, tokens }: { value: number; onChange: (v: number) => void; tokens: ThemeTokens }) {
  const trackWidth = useRef(0);
  const [width, setWidth] = useState(0);

  const valueToX = (v: number) => ((v - MIN_MEMBERS) / (MAX_MEMBERS - MIN_MEMBERS)) * width;
  const xToValue = (x: number) => {
    const ratio = Math.min(1, Math.max(0, x / width));
    return Math.round(MIN_MEMBERS + ratio * (MAX_MEMBERS - MIN_MEMBERS));
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        // Only claim the gesture once horizontal intent is clear — a touch
        // that starts on the track but moves mostly vertically (someone
        // trying to scroll the screen, since this slider sits inside a
        // ScrollView) should pass through to the parent instead of getting
        // stuck here.
        onMoveShouldSetPanResponder: (_evt, gesture) => Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onPanResponderMove: (_evt, gesture) => {
          if (trackWidth.current === 0) return;
          const x = gesture.moveX - gesture.x0 + valueToX(value);
          onChange(xToValue(x));
        },
        onPanResponderGrant: (evt) => {
          if (trackWidth.current === 0) return;
          onChange(xToValue(evt.nativeEvent.locationX));
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [value, width]
  );

  const onLayout = (e: LayoutChangeEvent) => {
    trackWidth.current = e.nativeEvent.layout.width;
    setWidth(e.nativeEvent.layout.width);
  };

  const thumbX = width > 0 ? valueToX(value) : 0;

  return (
    <View
      onLayout={onLayout}
      style={{ height: 32, justifyContent: "center" }}
      {...panResponder.panHandlers}
    >
      <View style={{ height: 6, borderRadius: 3, backgroundColor: tokens.border }} />
      <View style={{ position: "absolute", height: 6, borderRadius: 3, backgroundColor: tokens.primary, width: thumbX }} />
      <View
        style={{
          position: "absolute",
          left: Math.max(0, thumbX - 14),
          width: 28,
          height: 28,
          borderRadius: 14,
          backgroundColor: tokens.surface,
          borderWidth: 3,
          borderColor: tokens.primary,
        }}
      />
    </View>
  );
}

function RadioRow({ selected, title, subtitle, onPress, tokens }: {
  selected: boolean; title: string; subtitle: string; onPress?: () => void; tokens: ThemeTokens;
}) {
  const Wrapper = onPress ? TouchableOpacity : View;
  return (
    <Wrapper
      className="flex-row items-start mb-5"
      activeOpacity={0.7}
      {...(onPress ? { onPress } : {})}
    >
      <View
        style={{
          width: 22, height: 22, borderRadius: 11, marginTop: 1, marginRight: 12,
          borderWidth: 2, borderColor: tokens.primary,
          alignItems: "center", justifyContent: "center",
        }}
      >
        {selected && <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: tokens.primary }} />}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{title}</Text>
        <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 2 }]}>{subtitle}</Text>
      </View>
    </Wrapper>
  );
}

export function CreateGroupScreen({
  navigation,
}: RootStackScreenProps<"CreateGroup">) {
  const { tokens } = useTheme();

  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [selectedPreset, setSelectedPreset] = useState<number | null>(5000);
  const [customAmount, setCustomAmount] = useState("");
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [frequency, setFrequency] = useState<Frequency>("weekly");
  const [maxMembers, setMaxMembers] = useState(10);
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d;
  });
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [submitting, setSubmitting] = useState(false);

  const contributionAmount = showCustomInput
    ? parseInt(customAmount.replace(/,/g, ""), 10) || 0
    : selectedPreset ?? 0;

  const canSubmit = name.trim().length > 0 && location.trim().length > 0 && contributionAmount >= MIN_CONTRIBUTION_AMOUNT && !submitting;

  async function handleCreate() {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ success: boolean; groupId: string; name: string }>("/groups/create", {
        method: "POST",
        body: {
          name: name.trim(),
          location: location.trim(),
          contributionAmount,
          frequency,
          maxMembers,
          startDate: startDate.toISOString(),
          visibility,
        },
      });

      // Real group, real dashboard — no fake success screen. My Groups
      // (Profile) refetches on focus and /groups/discover reads live from
      // the DB, so the new group is already visible everywhere else.
      navigation.reset({
        index: 1,
        routes: [{ name: "MainTabs" }, { name: "GroupDashboard", params: { groupId: res.groupId } }],
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't create this group. Check your connection and try again.";
      Alert.alert("Couldn't Create Group", message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>Create Esusu Group</Text>
      </View>

      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingBottom: 48 }}>
        <Text style={[typography.body, { color: tokens.textSecondary, marginBottom: 24, lineHeight: 22 }]}>
          Set up your rotational esusu group. Invite people you know and trust.
        </Text>

        {/* Group Details */}
        <SectionLabel tokens={tokens}>Group Details</SectionLabel>

        <FieldLabel tokens={tokens}>Group Name</FieldLabel>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="e.g., Ogbete Traders Esusu"
          placeholderTextColor={tokens.textSecondary}
          style={[typography.body, {
            color: tokens.textPrimary, backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border,
            borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 14,
          }]}
        />
        <HelperText tokens={tokens}>Choose a name your members will recognize</HelperText>

        <FieldLabel tokens={tokens}>Location</FieldLabel>
        <TextInput
          value={location}
          onChangeText={setLocation}
          placeholder="e.g., Ogbete Main Market"
          placeholderTextColor={tokens.textSecondary}
          style={[typography.body, {
            color: tokens.textPrimary, backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border,
            borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 14,
          }]}
        />
        <HelperText tokens={tokens}>Where do members meet or operate?</HelperText>

        <Divider tokens={tokens} />

        {/* Contribution Settings */}
        <SectionLabel tokens={tokens}>Contribution Settings</SectionLabel>

        <FieldLabel tokens={tokens}>{frequencyAdverb(frequency)} Contribution Amount</FieldLabel>
        <View className="flex-row" style={{ flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
          {AMOUNT_PRESETS.map((amt) => {
            const isSelected = !showCustomInput && selectedPreset === amt;
            return (
              <TouchableOpacity
                key={amt}
                activeOpacity={0.7}
                onPress={() => { setSelectedPreset(amt); setShowCustomInput(false); }}
                style={{
                  paddingVertical: 14, paddingHorizontal: 18, borderRadius: radius.lg,
                  backgroundColor: isSelected ? tokens.card : tokens.surface,
                  borderWidth: 1.5, borderColor: isSelected ? tokens.primary : tokens.border,
                }}
              >
                <Text style={[typography.cardTitle, { color: isSelected ? tokens.primary : tokens.textPrimary }]}>
                  ₦{amt.toLocaleString()}
                </Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => setShowCustomInput(true)}
            style={{
              paddingVertical: 14, paddingHorizontal: 18, borderRadius: radius.lg,
              backgroundColor: showCustomInput ? tokens.card : tokens.surface,
              borderWidth: 1.5, borderColor: showCustomInput ? tokens.primary : tokens.border,
            }}
          >
            <Text style={[typography.cardTitle, { color: showCustomInput ? tokens.primary : tokens.textPrimary }]}>Custom</Text>
          </TouchableOpacity>
        </View>

        {showCustomInput && (
          <TextInput
            value={customAmount}
            onChangeText={(t) => setCustomAmount(t.replace(/[^0-9]/g, ""))}
            placeholder="Enter amount"
            placeholderTextColor={tokens.textSecondary}
            keyboardType="numeric"
            style={[typography.body, {
              color: tokens.textPrimary, backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border,
              borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 14, marginTop: 4, marginBottom: 4,
            }]}
          />
        )}
        <HelperText tokens={tokens}>{`Everyone contributes the same amount. Minimum ₦${MIN_CONTRIBUTION_AMOUNT.toLocaleString()} per cycle.`}</HelperText>

        <FieldLabel tokens={tokens}>How often?</FieldLabel>
        <View className="flex-row items-center" style={{ flexWrap: "wrap", gap: 20, marginBottom: 24 }}>
          {FREQUENCY_OPTIONS.map((opt) => {
            const selected = frequency === opt.value;
            return (
              <TouchableOpacity key={opt.value} activeOpacity={0.7} onPress={() => setFrequency(opt.value)} className="flex-row items-center">
                <View
                  style={{
                    width: 20, height: 20, borderRadius: 10, marginRight: 8,
                    borderWidth: 2, borderColor: tokens.primary, alignItems: "center", justifyContent: "center",
                  }}
                >
                  {selected && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: tokens.primary }} />}
                </View>
                <Text style={[typography.body, { color: tokens.textPrimary }]}>{opt.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Divider tokens={tokens} />

        {/* Group Size */}
        <SectionLabel tokens={tokens}>Group Size</SectionLabel>
        <FieldLabel tokens={tokens}>How many members?</FieldLabel>
        <View className="flex-row items-center" style={{ gap: 16, marginBottom: 8 }}>
          <View style={{
            width: 64, paddingVertical: 12, borderRadius: radius.lg, alignItems: "center",
            backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border,
          }}>
            <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{maxMembers}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <GroupSizeSlider value={maxMembers} onChange={setMaxMembers} tokens={tokens} />
          </View>
        </View>
        <HelperText tokens={tokens}>Minimum 5, maximum 20. Smaller groups cycle faster.</HelperText>

        <Divider tokens={tokens} />

        {/* Start Date */}
        <SectionLabel tokens={tokens}>Start Date</SectionLabel>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => setShowDatePicker(true)}
          className="flex-row items-center"
          style={{
            backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border,
            borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 14,
          }}
        >
          <Ionicons name="calendar-outline" size={20} color={tokens.textPrimary} style={{ marginRight: 10 }} />
          <Text style={[typography.body, { color: tokens.textPrimary }]}>
            {startDate.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" })}
          </Text>
        </TouchableOpacity>
        <HelperText tokens={tokens}>Give members time to join and prepare</HelperText>
        {showDatePicker && (
          <DateTimePicker
            value={startDate}
            mode="date"
            display={Platform.OS === "ios" ? "inline" : "default"}
            minimumDate={new Date()}
            onChange={(_, date) => { setShowDatePicker(Platform.OS === "ios"); if (date) setStartDate(date); }}
          />
        )}

        <Divider tokens={tokens} />

        {/* Payout Order — informational only, not user-selectable. The Rule
            Engine (backend) always ranks payout order automatically from
            Trust + Group Behavioral Intelligence + contribution history —
            there is no manual-assignment code path to expose here. */}
        <SectionLabel tokens={tokens}>Payout Order</SectionLabel>
        <View
          className="flex-row items-start"
          style={{
            backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border,
            borderRadius: radius.lg, padding: 16, marginBottom: 8,
          }}
        >
          <Ionicons name="checkmark-circle" size={20} color={tokens.primary} style={{ marginRight: 10, marginTop: 1 }} />
          <Text style={[typography.cardTitle, { color: tokens.textPrimary, flex: 1 }]}>
            Automatically assigned based on contribution history, reliability and trust.
          </Text>
        </View>
        <HelperText tokens={tokens}>
          Members become eligible earlier by consistently contributing on time. New or unproven
          members typically receive later payout positions until they build a contribution history.
        </HelperText>

        <Divider tokens={tokens} />

        {/* Who can join? */}
        <SectionLabel tokens={tokens}>Who can join?</SectionLabel>
        <RadioRow
          selected={visibility === "private"}
          title="Private - Invitation only"
          subtitle="For people you know"
          onPress={() => setVisibility("private")}
          tokens={tokens}
        />
        <RadioRow
          selected={visibility === "public"}
          title="Public - Anyone can request to join"
          subtitle="Discoverable by others"
          onPress={() => setVisibility("public")}
          tokens={tokens}
        />

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleCreate}
          disabled={!canSubmit}
          style={{
            marginTop: 12, borderRadius: radius.lg ?? 18, paddingVertical: 18, alignItems: "center",
            backgroundColor: canSubmit ? tokens.primary : tokens.disabled,
          }}
        >
          {submitting ? (
            <ActivityIndicator color={tokens.onPrimary} />
          ) : (
            <Text style={[typography.button, { fontSize: 17, color: canSubmit ? tokens.onPrimary : tokens.textSecondary }]}>
              Create Group
            </Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
