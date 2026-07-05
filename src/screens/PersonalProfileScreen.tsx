import { useState } from "react";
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

// ─── Circular progress ring (two-half D-shape rotation) ──────────────────────
const CP_SIZE = 56;
const CP_HALF = CP_SIZE / 2;
const CP_STROKE = 5;
const CP_INNER = CP_SIZE - CP_STROKE * 2;

function CircularProgress({ percent }: { percent: number }) {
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
        backgroundColor: "#07B33B",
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
          backgroundColor: "#E5E7EB",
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
          backgroundColor: "#F9FAFB",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: 11, fontWeight: "800", color: "#07B33B" }}>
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
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  last?: boolean;
}) {
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        borderRightWidth: last ? 0 : 1,
        borderRightColor: "#E5E7EB",
        paddingVertical: 4,
      }}
    >
      <Ionicons name={icon} size={18} color="#07B33B" />
      <Text style={{ fontSize: 11, color: "#6B7280", marginTop: 5, textAlign: "center" }}>
        {label}
      </Text>
      <Text style={{ fontSize: 13, fontWeight: "700", color: "#07B33B", marginTop: 2, textAlign: "center" }}>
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
};

function InfoRow({ icon, label, value, verified, cannotChange, last, onPress }: InfoRowProps) {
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
        borderBottomColor: "#F3F4F6",
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: "#EAF9EF",
          alignItems: "center",
          justifyContent: "center",
          marginRight: 14,
          flexShrink: 0,
        }}
      >
        <Ionicons name={icon} size={18} color="#07B33B" />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 12, color: "#6B7280", marginBottom: 2 }}>{label}</Text>
        <Text style={{ fontSize: 15, fontWeight: "700", color: "#1F2937" }}>{value}</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", marginLeft: 8 }}>
        {verified && (
          <View
            style={{
              backgroundColor: "#EAF9EF",
              borderRadius: 20,
              paddingHorizontal: 10,
              paddingVertical: 4,
              marginRight: 8,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "700", color: "#07B33B" }}>Verified</Text>
          </View>
        )}
        {cannotChange && (
          <View style={{ flexDirection: "row", alignItems: "center", marginRight: 8 }}>
            <Ionicons name="lock-closed-outline" size={13} color="#9CA3AF" />
            <Text style={{ fontSize: 11, color: "#9CA3AF", fontWeight: "500", marginLeft: 3 }}>
              Cannot be changed
            </Text>
          </View>
        )}
        <Ionicons name="chevron-forward" size={16} color="#D1D5DB" />
      </View>
    </TouchableOpacity>
  );
}

// ─── Combined BVN + NIN identity row ─────────────────────────────────────────
function IdentityRow({ onPress }: { onPress: () => void }) {
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      style={{
        paddingRight: 16,
        borderBottomWidth: 1,
        borderBottomColor: "#F3F4F6",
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
            backgroundColor: "#EAF9EF",
            alignItems: "center",
            justifyContent: "center",
            marginRight: 14,
            flexShrink: 0,
          }}
        >
          <Ionicons name="shield-checkmark-outline" size={18} color="#07B33B" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 12, color: "#6B7280", marginBottom: 2 }}>
            Bank Verification Number (BVN)
          </Text>
          <Text style={{ fontSize: 15, fontWeight: "700", color: "#1F2937" }}>
            ••••••••1234
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <View
            style={{
              backgroundColor: "#EAF9EF",
              borderRadius: 20,
              paddingHorizontal: 10,
              paddingVertical: 4,
              marginRight: 8,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "700", color: "#07B33B" }}>Verified</Text>
          </View>
          {/* Chevron + lock — only shown once on the right of the whole block */}
          <View style={{ alignItems: "center" }}>
            <Ionicons name="lock-closed-outline" size={13} color="#9CA3AF" />
            <Ionicons name="chevron-forward" size={16} color="#D1D5DB" style={{ marginTop: 2 }} />
          </View>
        </View>
      </View>

      {/* Grey separator between BVN and NIN */}
      <View
        style={{
          height: 1,
          backgroundColor: "#F3F4F6",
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
            backgroundColor: "#EAF9EF",
            alignItems: "center",
            justifyContent: "center",
            marginRight: 14,
            flexShrink: 0,
          }}
        >
          <Ionicons name="card-outline" size={18} color="#07B33B" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 12, color: "#6B7280", marginBottom: 2 }}>
            National Identity Number (NIN)
          </Text>
          <Text style={{ fontSize: 15, fontWeight: "700", color: "#1F2937" }}>
            •••••••••11
          </Text>
        </View>
        <View
          style={{
            backgroundColor: "#EAF9EF",
            borderRadius: 20,
            paddingHorizontal: 10,
            paddingVertical: 4,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: "700", color: "#07B33B" }}>Verified</Text>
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
}: {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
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
            backgroundColor: "#fff",
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            paddingTop: 12,
            paddingBottom: 36,
          }}
        >
          {/* Handle */}
          <View style={{ alignItems: "center", marginBottom: 20 }}>
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: "#E5E7EB" }} />
          </View>

          {/* Title */}
          <View style={{ alignItems: "center", marginBottom: 6 }}>
            <View
              style={{
                width: 52,
                height: 52,
                borderRadius: 26,
                backgroundColor: "#EAF9EF",
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 14,
              }}
            >
              <Ionicons name="lock-closed" size={24} color="#07B33B" />
            </View>
            <Text style={{ fontSize: 20, fontWeight: "800", color: "#0B5D2A" }}>
              Enter Your PIN
            </Text>
            <Text style={{ fontSize: 14, color: "#6B7280", marginTop: 6 }}>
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
                  backgroundColor: i < pin.length ? "#07B33B" : "#E5E7EB",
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
                      backgroundColor: key === "" ? "transparent" : key === "⌫" ? "#F3F4F6" : "#F9FAFB",
                      alignItems: "center",
                      justifyContent: "center",
                      borderWidth: key === "" ? 0 : 1,
                      borderColor: key === "⌫" ? "#E5E7EB" : "#E5E7EB",
                    }}
                  >
                    {key === "⌫" ? (
                      <Ionicons name="backspace-outline" size={22} color="#374151" />
                    ) : (
                      <Text style={{ fontSize: 24, fontWeight: "700", color: "#1F2937" }}>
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
            <Text style={{ fontSize: 16, fontWeight: "700", color: "#9CA3AF" }}>Cancel</Text>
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
  const [pinVisible, setPinVisible] = useState(false);

  function handleIdentityTap() {
    setPinVisible(true);
  }

  function handlePinSuccess() {
    setPinVisible(false);
    navigation.navigate("BvnNin");
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F9FAFB" }} edges={["top"]}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: "#fff",
          borderBottomWidth: 1,
          borderBottomColor: "#F3F4F6",
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={26} color="#111827" />
        </TouchableOpacity>
        <Text style={{ fontSize: 18, fontWeight: "800", color: "#0B5D2A" }}>My Profile</Text>
        <TouchableOpacity
          onPress={() => navigation.navigate("NotificationInbox")}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="notifications-outline" size={24} color="#111827" />
          <View
            style={{
              position: "absolute",
              top: 6,
              right: 5,
              backgroundColor: "#07B33B",
              borderRadius: 8,
              minWidth: 16,
              height: 16,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 3,
            }}
          >
            <Text style={{ fontSize: 9, fontWeight: "800", color: "#fff" }}>3</Text>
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
            backgroundColor: "#fff",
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
                  backgroundColor: "#EAF9EF",
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 2,
                  borderColor: "#D4F0DD",
                }}
              >
                <Text style={{ fontSize: 24, fontWeight: "800", color: "#0B5D2A", letterSpacing: 1 }}>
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
                  backgroundColor: "#07B33B",
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 2,
                  borderColor: "#fff",
                }}
              >
                <Ionicons name="camera" size={13} color="#fff" />
              </View>
            </View>

            {/* Name + username + Verified Member */}
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}>
                <Text style={{ fontSize: 16, fontWeight: "800", color: "#1F2937", marginRight: 6 }}>
                  Emeka Okafor
                </Text>
                <Ionicons name="checkmark-circle" size={18} color="#07B33B" />
              </View>
              <Text style={{ fontSize: 13, color: "#6B7280", marginTop: 2 }}>@emeka_okafor</Text>
              <View
                style={{
                  alignSelf: "flex-start",
                  marginTop: 8,
                  backgroundColor: "#EAF9EF",
                  borderRadius: 20,
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                  borderWidth: 1,
                  borderColor: "#D4F0DD",
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: "#07B33B" }}>
                  Verified Member
                </Text>
              </View>
            </View>

            {/* Tier 2 card */}
            <View
              style={{
                marginLeft: 10,
                backgroundColor: "#F9FAFB",
                borderRadius: 14,
                padding: 12,
                alignItems: "flex-start",
                minWidth: 110,
                borderWidth: 1,
                borderColor: "#E5E7EB",
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 4 }}>
                <View
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 6,
                    backgroundColor: "#EAF9EF",
                    alignItems: "center",
                    justifyContent: "center",
                    marginRight: 6,
                  }}
                >
                  <Ionicons name="shield" size={16} color="#07B33B" />
                </View>
                <Text style={{ fontSize: 14, fontWeight: "800", color: "#0B5D2A" }}>TIER 2</Text>
              </View>
              <Text style={{ fontSize: 11, color: "#6B7280", marginBottom: 6 }}>
                Trusted Member
              </Text>
              <TouchableOpacity>
                <Text style={{ fontSize: 11, fontWeight: "700", color: "#07B33B" }}>
                  View Benefits &gt;
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Stats row */}
          <View
            style={{
              flexDirection: "row",
              borderTopWidth: 1,
              borderTopColor: "#F3F4F6",
              marginTop: 16,
              paddingTop: 14,
            }}
          >
            <StatCol icon="calendar-outline" label={"Member since"} value="May 2024" />
            <StatCol icon="shield-checkmark-outline" label="Trust Score" value="85/100" />
            <StatCol icon="people-outline" label="Groups" value="7" />
            <StatCol icon="swap-horizontal-outline" label="Transactions" value="124" last />
          </View>

          {/* Profile completion banner */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: "#F9FAFB",
              borderRadius: 14,
              padding: 14,
              marginTop: 14,
              borderWidth: 1,
              borderColor: "#E5E7EB",
            }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: "#EAF9EF",
                alignItems: "center",
                justifyContent: "center",
                marginRight: 12,
                flexShrink: 0,
              }}
            >
              <Ionicons name="person-circle-outline" size={20} color="#07B33B" />
            </View>
            <Text style={{ flex: 1, fontSize: 12, color: "#6B7280", lineHeight: 17 }}>
              Complete your profile to increase your limits and unlock more features.
            </Text>
            <View style={{ marginLeft: 14, alignItems: "center" }}>
              <CircularProgress percent={80} />
              <Text style={{ fontSize: 11, fontWeight: "700", color: "#07B33B", marginTop: 5 }}>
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
            <Text style={{ fontSize: 17, fontWeight: "800", color: "#1F2937" }}>
              Personal Information
            </Text>
            <TouchableOpacity
              onPress={() => navigation.navigate("EditProfile")}
              style={{ flexDirection: "row", alignItems: "center" }}
            >
              <Text style={{ fontSize: 14, fontWeight: "700", color: "#07B33B", marginRight: 4 }}>
                Edit
              </Text>
              <Ionicons name="create-outline" size={16} color="#07B33B" />
            </TouchableOpacity>
          </View>

          <View
            style={{
              backgroundColor: "#fff",
              borderRadius: 18,
              shadowColor: "#000",
              shadowOpacity: 0.05,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
              overflow: "hidden",
            }}
          >
            <InfoRow icon="person-outline" label="Full Name" value="Emeka Okafor" />
            <InfoRow
              icon="call-outline"
              label="Phone Number"
              value="+234 901 234 5678"
              verified
              onPress={() => navigation.navigate("ChangePhone")}
            />
            <InfoRow
              icon="mail-outline"
              label="Email Address"
              value="emeka.okafor@email.com"
              verified
              onPress={() => navigation.navigate("ChangeEmail")}
            />
            <InfoRow
              icon="calendar-outline"
              label="Date of Birth"
              value="July 10, 1992"
              cannotChange
            />

            {/* Combined BVN + NIN row (PIN-gated) */}
            <IdentityRow onPress={handleIdentityTap} />

            <InfoRow icon="location-outline" label="Address" value="Lagos, Nigeria" last />
          </View>
        </View>
      </ScrollView>

      {/* PIN verification modal */}
      <PinModal
        visible={pinVisible}
        onClose={() => setPinVisible(false)}
        onSuccess={handlePinSuccess}
      />
    </SafeAreaView>
  );
}
