import { useState, useEffect } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Modal,
  Vibration,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { usePrivacy } from "../theme/PrivacyProvider";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";
import { apiRequest } from "../lib/apiClient";

// ─── Circular progress ring (two-half D-shape rotation) ──────────────────────
const CP_SIZE = 56;
const CP_HALF = CP_SIZE / 2;
const CP_STROKE = 5;
const CP_INNER = CP_SIZE - CP_STROKE * 2;

function CircularProgress({ percent, tokens }: { percent: number; tokens: ThemeTokens }) {
  const deg = (percent / 100) * 360;
  const rightRotation = Math.min(deg, 180) - 180;
  const leftRotation = Math.max(deg - 180, 0);

  const DShape = (
    <View
      style={{
        position: "absolute",
        left: CP_HALF,
        top: 0,
        width: CP_HALF,
        height: CP_SIZE,
        backgroundColor: tokens.primary,
        borderTopRightRadius: CP_HALF,
        borderBottomRightRadius: CP_HALF,
      }}
    />
  );

  return (
    <View style={{ width: CP_SIZE, height: CP_SIZE }}>
      <View
        style={{
          position: "absolute",
          width: CP_SIZE,
          height: CP_SIZE,
          borderRadius: CP_HALF,
          backgroundColor: tokens.border,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: CP_HALF,
          top: 0,
          width: CP_HALF,
          height: CP_SIZE,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            position: "absolute",
            left: -CP_HALF,
            top: 0,
            width: CP_SIZE,
            height: CP_SIZE,
            transform: [{ rotate: `${rightRotation}deg` }],
          }}
        >
          {DShape}
        </View>
      </View>
      {leftRotation > 0 && (
        <View
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: CP_HALF,
            height: CP_SIZE,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: CP_SIZE,
              height: CP_SIZE,
              transform: [{ rotate: `${leftRotation}deg` }],
            }}
          >
            {DShape}
          </View>
        </View>
      )}
      <View
        style={{
          position: "absolute",
          top: CP_STROKE,
          left: CP_STROKE,
          width: CP_INNER,
          height: CP_INNER,
          borderRadius: CP_INNER / 2,
          backgroundColor: tokens.background,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={[typography.smallLabel, { color: tokens.primary }]}>
          {percent}%
        </Text>
      </View>
    </View>
  );
}

// ─── Stat column ──────────────────────────────────────────────────────────────
function StatCol({
  icon,
  label,
  value,
  last,
  tokens,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  last?: boolean;
  tokens: ThemeTokens;
}) {
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        borderRightWidth: last ? 0 : 1,
        borderRightColor: tokens.border,
        paddingVertical: 4,
      }}
    >
      <Ionicons name={icon} size={18} color={tokens.primary} />
      <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 5, textAlign: "center" }]}>
        {label}
      </Text>
      <Text style={[typography.label, { color: tokens.primary, marginTop: 2, textAlign: "center" }]}>
        {value}
      </Text>
    </View>
  );
}

// ─── Standard info row ───────────────────────────────────────────────────────
type InfoRowProps = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  verified?: boolean;
  cannotChange?: boolean;
  last?: boolean;
  onPress?: () => void;
  tokens: ThemeTokens;
};

function InfoRow({ icon, label, value, verified, cannotChange, last, onPress, tokens }: InfoRowProps) {
  return (
    <TouchableOpacity
      activeOpacity={onPress ? 0.7 : 1}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: tokens.border,
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: tokens.card,
          alignItems: "center",
          justifyContent: "center",
          marginRight: 14,
          flexShrink: 0,
        }}
      >
        <Ionicons name={icon} size={18} color={tokens.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 2 }]}>{label}</Text>
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{value}</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", marginLeft: 8 }}>
        {verified && (
          <View
            style={{
              backgroundColor: tokens.card,
              borderRadius: 20,
              paddingHorizontal: 10,
              paddingVertical: 4,
              marginRight: 8,
            }}
          >
            <Text style={[typography.smallLabel, { color: tokens.primary }]}>Verified</Text>
          </View>
        )}
        {cannotChange && (
          <View style={{ flexDirection: "row", alignItems: "center", marginRight: 8 }}>
            <Ionicons name="lock-closed-outline" size={13} color={tokens.textSecondary} />
            <Text style={[typography.caption, { color: tokens.textSecondary, marginLeft: 3 }]}>
              Cannot be changed
            </Text>
          </View>
        )}
        <Ionicons name="chevron-forward" size={16} color={tokens.textSecondary} />
      </View>
    </TouchableOpacity>
  );
}

// ─── Combined BVN + NIN identity row ─────────────────────────────────────────
function IdentityRow({ onPress, tokens }: { onPress: () => void; tokens: ThemeTokens }) {
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      style={{
        paddingRight: 16,
        borderBottomWidth: 1,
        borderBottomColor: tokens.border,
      }}
    >
      {/* BVN section */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 16,
          paddingVertical: 14,
        }}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: tokens.card,
            alignItems: "center",
            justifyContent: "center",
            marginRight: 14,
            flexShrink: 0,
          }}
        >
          <Ionicons name="shield-checkmark-outline" size={18} color={tokens.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 2 }]}>
            Bank Verification Number (BVN)
          </Text>
          <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
            ••••••••1234
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <View
            style={{
              backgroundColor: tokens.card,
              borderRadius: 20,
              paddingHorizontal: 10,
              paddingVertical: 4,
              marginRight: 8,
            }}
          >
            <Text style={[typography.smallLabel, { color: tokens.primary }]}>Verified</Text>
          </View>
          {/* Chevron + lock — only shown once on the right of the whole block */}
          <View style={{ alignItems: "center" }}>
            <Ionicons name="lock-closed-outline" size={13} color={tokens.textSecondary} />
            <Ionicons name="chevron-forward" size={16} color={tokens.textSecondary} style={{ marginTop: 2 }} />
          </View>
        </View>
      </View>

      {/* Separator between BVN and NIN */}
      <View
        style={{
          height: 1,
          backgroundColor: tokens.border,
          marginLeft: 54,
          marginRight: 0,
        }}
      />

      {/* NIN section */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 16,
          paddingVertical: 14,
        }}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: tokens.card,
            alignItems: "center",
            justifyContent: "center",
            marginRight: 14,
            flexShrink: 0,
          }}
        >
          <Ionicons name="card-outline" size={18} color={tokens.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 2 }]}>
            National Identity Number (NIN)
          </Text>
          <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
            •••••••••11
          </Text>
        </View>
        <View
          style={{
            backgroundColor: tokens.card,
            borderRadius: 20,
            paddingHorizontal: 10,
            paddingVertical: 4,
          }}
        >
          <Text style={[typography.smallLabel, { color: tokens.primary }]}>Verified</Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

// ─── PIN numpad modal ─────────────────────────────────────────────────────────
const PIN_LENGTH = 4;
const CORRECT_PIN = "1234";
const NUMPAD = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["", "0", "⌫"],
];

function PinModal({
  visible,
  onClose,
  onSuccess,
  tokens,
}: {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
  tokens: ThemeTokens;
}) {
  const [pin, setPin] = useState("");
  const [shake, setShake] = useState(false);

  function handleKey(key: string) {
    if (key === "⌫") {
      setPin((p) => p.slice(0, -1));
      return;
    }
    if (key === "") return;
    if (pin.length >= PIN_LENGTH) return;

    const next = pin + key;
    setPin(next);

    if (next.length === PIN_LENGTH) {
      if (next === CORRECT_PIN) {
        setPin("");
        onSuccess();
      } else {
        Vibration.vibrate(200);
        setShake(true);
        setTimeout(() => {
          setShake(false);
          setPin("");
        }, 600);
      }
    }
  }

  function handleClose() {
    setPin("");
    onClose();
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: "rgba(0,0,0,0.5)",
          justifyContent: "flex-end",
        }}
      >
        <View
          style={{
            backgroundColor: tokens.surface,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            paddingTop: 12,
            paddingBottom: 36,
          }}
        >
          {/* Handle */}
          <View style={{ alignItems: "center", marginBottom: 20 }}>
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: tokens.border }} />
          </View>

          {/* Title */}
          <View style={{ alignItems: "center", marginBottom: 6 }}>
            <View
              style={{
                width: 52,
                height: 52,
                borderRadius: 26,
                backgroundColor: tokens.card,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 14,
              }}
            >
              <Ionicons name="lock-closed" size={24} color={tokens.primary} />
            </View>
            <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>
              Enter Your PIN
            </Text>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 6 }]}>
              Confirm your identity to view BVN & NIN
            </Text>
          </View>

          {/* PIN dots */}
          <View
            style={{
              flexDirection: "row",
              justifyContent: "center",
              gap: 16,
              marginTop: 20,
              marginBottom: 28,
            }}
          >
            {Array.from({ length: PIN_LENGTH }).map((_, i) => (
              <View
                key={i}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  backgroundColor: i < pin.length ? tokens.primary : tokens.disabled,
                  transform: shake ? [{ translateX: (i % 2 === 0 ? -4 : 4) }] : [],
                }}
              />
            ))}
          </View>

          {/* Numpad */}
          <View style={{ paddingHorizontal: 40 }}>
            {NUMPAD.map((row, ri) => (
              <View
                key={ri}
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  marginBottom: 12,
                }}
              >
                {row.map((key, ki) => (
                  <TouchableOpacity
                    key={ki}
                    onPress={() => handleKey(key)}
                    activeOpacity={key === "" ? 1 : 0.7}
                    style={{
                      width: 72,
                      height: 72,
                      borderRadius: 36,
                      backgroundColor: key === "" ? "transparent" : key === "⌫" ? tokens.border : tokens.background,
                      alignItems: "center",
                      justifyContent: "center",
                      borderWidth: key === "" ? 0 : 1,
                      borderColor: tokens.border,
                    }}
                  >
                    {key === "⌫" ? (
                      <Ionicons name="backspace-outline" size={22} color={tokens.textPrimary} />
                    ) : (
                      <Text style={[typography.screenTitle, { fontSize: 24, color: tokens.textPrimary }]}>
                        {key}
                      </Text>
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            ))}
          </View>

          {/* Cancel */}
          <TouchableOpacity
            onPress={handleClose}
            style={{ alignItems: "center", marginTop: 4 }}
            activeOpacity={0.7}
          >
            <Text style={[typography.button, { color: tokens.textSecondary }]}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────
export function PersonalProfileScreen({
  navigation,
}: RootStackScreenProps<"PersonalProfile">) {
  const { tokens } = useTheme();
  const { hideStats, setHideStats } = usePrivacy();
  const [pinVisible, setPinVisible] = useState(false);
  const [currentTier, setCurrentTier] = useState<number | null>(null);

  useEffect(() => {
    apiRequest<{ currentTier: number }>("/wallet/account-limits")
      .then((data) => setCurrentTier(data.currentTier))
      .catch((err) => console.error("[PROFILE] Failed to load account tier:", (err as Error).message));
  }, []);

  function handleIdentityTap() {
    setPinVisible(true);
  }

  function handlePinSuccess() {
    setPinVisible(false);
    navigation.navigate("BvnNin");
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: tokens.surface,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text style={[typography.screenTitle, { color: tokens.primaryDark, fontSize: 18 }]}>My Profile</Text>
        <TouchableOpacity
          onPress={() => navigation.navigate("NotificationInbox")}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="notifications-outline" size={24} color={tokens.textPrimary} />
          <View
            style={{
              position: "absolute",
              top: 6,
              right: 5,
              backgroundColor: tokens.primary,
              borderRadius: 8,
              minWidth: 16,
              height: 16,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 3,
            }}
          >
            <Text style={[typography.smallLabel, { fontSize: 9, color: tokens.onPrimary }]}>3</Text>
          </View>
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {/* ── Profile hero card ────────────────────────────────────────────── */}
        <View
          style={{
            marginHorizontal: 16,
            marginTop: 16,
            backgroundColor: tokens.surface,
            borderRadius: 20,
            padding: 18,
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 16,
            shadowOffset: { width: 0, height: 4 },
            elevation: 4,
          }}
        >
          {/* Top row: avatar | name/badge | tier */}
          <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
            {/* Avatar */}
            <View style={{ marginRight: 14 }}>
              <View
                style={{
                  width: 76,
                  height: 76,
                  borderRadius: 38,
                  backgroundColor: tokens.card,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 2,
                  borderColor: tokens.border,
                }}
              >
                <Text style={[typography.display, { fontSize: 24, lineHeight: 28, color: tokens.primaryDark, letterSpacing: 1 }]}>
                  EO
                </Text>
              </View>
              <View
                style={{
                  position: "absolute",
                  bottom: 0,
                  right: 0,
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  backgroundColor: tokens.primary,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 2,
                  borderColor: tokens.surface,
                }}
              >
                <Ionicons name="camera" size={13} color={tokens.onPrimary} />
              </View>
            </View>

            {/* Name + username + Verified Member */}
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginRight: 6 }]}>
                  Emeka Okafor
                </Text>
                <Ionicons name="checkmark-circle" size={18} color={tokens.primary} />
              </View>
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>@emeka_okafor</Text>
              <View
                style={{
                  alignSelf: "flex-start",
                  marginTop: 8,
                  backgroundColor: tokens.card,
                  borderRadius: 20,
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                  borderWidth: 1,
                  borderColor: tokens.border,
                }}
              >
                <Text style={[typography.smallLabel, { color: tokens.primary }]}>
                  Verified Member
                </Text>
              </View>
            </View>

            {/* Tier card */}
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => navigation.navigate("AccountLimits")}
              style={{
                marginLeft: 10,
                backgroundColor: tokens.background,
                borderRadius: 14,
                padding: 12,
                alignItems: "flex-start",
                minWidth: 110,
                borderWidth: 1,
                borderColor: tokens.border,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 4 }}>
                <View
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 6,
                    backgroundColor: tokens.card,
                    alignItems: "center",
                    justifyContent: "center",
                    marginRight: 6,
                  }}
                >
                  <Ionicons name="shield" size={16} color={tokens.primary} />
                </View>
                <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.primaryDark }]}>
                  TIER {currentTier ?? "—"}
                </Text>
              </View>
              <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 6 }]}>
                Trusted Member
              </Text>
              <Text style={[typography.smallLabel, { color: tokens.primary }]}>
                View Benefits &gt;
              </Text>
            </TouchableOpacity>
          </View>

          {/* Stats row */}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: 16 }}>
            <TouchableOpacity
              onPress={() => setHideStats(!hideStats)}
              activeOpacity={0.7}
              hitSlop={8}
              style={{ flexDirection: "row", alignItems: "center" }}
            >
              <Ionicons name={hideStats ? "eye-off-outline" : "eye-outline"} size={16} color={tokens.textSecondary} />
              <Text style={[typography.caption, { color: tokens.textSecondary, marginLeft: 4 }]}>
                {hideStats ? "Show stats" : "Hide stats"}
              </Text>
            </TouchableOpacity>
          </View>
          <View
            style={{
              flexDirection: "row",
              borderTopWidth: 1,
              borderTopColor: tokens.border,
              marginTop: 6,
              paddingTop: 14,
            }}
          >
            <StatCol icon="calendar-outline" label={"Member since"} value="May 2024" tokens={tokens} />
            <StatCol icon="shield-checkmark-outline" label="Trust Score" value={hideStats ? "••••" : "85/100"} tokens={tokens} />
            <StatCol icon="people-outline" label="Groups" value="7" tokens={tokens} />
            <StatCol icon="swap-horizontal-outline" label="Transactions" value={hideStats ? "••••" : "124"} last tokens={tokens} />
          </View>

          {/* Profile completion banner */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: tokens.background,
              borderRadius: 14,
              padding: 14,
              marginTop: 14,
              borderWidth: 1,
              borderColor: tokens.border,
            }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: tokens.card,
                alignItems: "center",
                justifyContent: "center",
                marginRight: 12,
                flexShrink: 0,
              }}
            >
              <Ionicons name="person-circle-outline" size={20} color={tokens.primary} />
            </View>
            <Text style={[typography.caption, { flex: 1, color: tokens.textSecondary }]}>
              Complete your profile to increase your limits and unlock more features.
            </Text>
            <View style={{ marginLeft: 14, alignItems: "center" }}>
              <CircularProgress percent={80} tokens={tokens} />
              <Text style={[typography.smallLabel, { color: tokens.primary, marginTop: 5 }]}>
                Complete
              </Text>
            </View>
          </View>
        </View>

        {/* ── Personal Information ─────────────────────────────────────────── */}
        <View style={{ marginHorizontal: 16, marginTop: 24 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 12,
            }}
          >
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>
              Personal Information
            </Text>
            <TouchableOpacity
              onPress={() => navigation.navigate("EditProfile")}
              style={{ flexDirection: "row", alignItems: "center" }}
            >
              <Text style={[typography.label, { color: tokens.primary, marginRight: 4 }]}>
                Edit
              </Text>
              <Ionicons name="create-outline" size={16} color={tokens.primary} />
            </TouchableOpacity>
          </View>

          <View
            style={{
              backgroundColor: tokens.surface,
              borderRadius: 18,
              shadowColor: "#000",
              shadowOpacity: 0.05,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
              overflow: "hidden",
            }}
          >
            <InfoRow icon="person-outline" label="Full Name" value="Emeka Okafor" tokens={tokens} />
            <InfoRow
              icon="call-outline"
              label="Phone Number"
              value="+234 901 234 5678"
              verified
              onPress={() => navigation.navigate("ChangePhone")}
              tokens={tokens}
            />
            <InfoRow
              icon="mail-outline"
              label="Email Address"
              value="emeka.okafor@email.com"
              verified
              onPress={() => navigation.navigate("ChangeEmail")}
              tokens={tokens}
            />
            <InfoRow
              icon="calendar-outline"
              label="Date of Birth"
              value="July 10, 1992"
              cannotChange
              tokens={tokens}
            />

            {/* Combined BVN + NIN row (PIN-gated) */}
            <IdentityRow onPress={handleIdentityTap} tokens={tokens} />

            <InfoRow icon="location-outline" label="Address" value="Lagos, Nigeria" last tokens={tokens} />
          </View>
        </View>
      </ScrollView>

      {/* PIN verification modal */}
      <PinModal
        visible={pinVisible}
        onClose={() => setPinVisible(false)}
        onSuccess={handlePinSuccess}
        tokens={tokens}
      />
    </SafeAreaView>
  );
}
