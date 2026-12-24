import { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, Modal, Linking } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { NETWORKS } from "../../data/billsData";
import type { Network } from "../../data/billsData";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { cleanPhoneInput, normalizeNigerianMobile } from "../../lib/phoneNumber";
import { pickContactNumber, type PickedNumber } from "../../lib/pickContact";

// The network + recipient-number card shared by Airtime and Data: the same
// card, the same contact button, the same rules, so the two screens cannot
// drift apart. Manual entry is always available — the contact button is a
// convenience, never a gate.
type Notice = { tone: "info" | "warning"; message: string; settings?: boolean };

export function RecipientCard({
  network,
  onNetworkChange,
  phone,
  onPhoneChange,
  invalid = false,
}: {
  network: Network;
  onNetworkChange: (n: Network) => void;
  phone: string;
  onPhoneChange: (p: string) => void;
  invalid?: boolean;
}) {
  const { tokens } = useTheme();
  const [showNetworkPicker, setShowNetworkPicker] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [choices, setChoices] = useState<{ name: string; numbers: PickedNumber[] } | null>(null);
  const [picking, setPicking] = useState(false);

  async function openContacts() {
    if (picking) return;
    setNotice(null);
    setPicking(true);
    const result = await pickContactNumber();
    setPicking(false);
    switch (result.kind) {
      case "picked":
        if (result.numbers.length === 1) onPhoneChange(result.numbers[0].number);
        else setChoices({ name: result.name, numbers: result.numbers });
        break;
      case "no_number":
        setNotice({ tone: "info", message: `${result.name} doesn't have a Nigerian mobile number saved. Pick another contact or type the number.` });
        break;
      case "denied":
        setNotice({
          tone: "warning",
          message: result.canAskAgain
            ? "Contacts access was declined. You can still type the number."
            : "Contacts access is turned off for CHiUBA. Turn it on in Settings to pick a contact, or type the number.",
          settings: !result.canAskAgain,
        });
        break;
      case "unavailable":
        setNotice({ tone: "info", message: "Picking from contacts isn't available right now. Type the number instead." });
        break;
      case "cancelled":
        break;
    }
  }

  const complete = normalizeNigerianMobile(phone) !== null;

  return (
    <View
      className="mx-5 rounded-2xl p-5"
      style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
    >
      <View className="flex-row items-center gap-3">
        <TouchableOpacity
          className="flex-row items-center rounded-2xl px-4 py-3.5"
          style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
          onPress={() => setShowNetworkPicker(!showNetworkPicker)}
          accessibilityLabel={`Network: ${network.name}. Tap to change`}
        >
          {/* Network's own brand color — not app theme, so its text stays a
              literal white for guaranteed readability. */}
          <View className="h-10 w-10 rounded-full items-center justify-center mr-2" style={{ backgroundColor: network.color }}>
            <Text style={[typography.cardTitle, { fontSize: 16, color: "#fff" }]}>{network.name.charAt(0)}</Text>
          </View>
          <Text style={[typography.cardTitle, { fontSize: 18, marginRight: 4, color: tokens.textPrimary }]}>{network.name}</Text>
          <Ionicons name="chevron-down" size={18} color={tokens.textSecondary} />
        </TouchableOpacity>

        <View
          className="flex-1 flex-row items-center rounded-2xl px-4 py-3.5"
          style={{ backgroundColor: tokens.card, borderWidth: invalid ? 2 : 1, borderColor: invalid ? tokens.error : tokens.border }}
        >
          <TextInput
            className="flex-1"
            style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}
            placeholder="Mobile Number"
            placeholderTextColor={tokens.textSecondary}
            keyboardType="phone-pad"
            value={phone}
            onChangeText={(t) => onPhoneChange(cleanPhoneInput(t))}
            onBlur={() => {
              const n = normalizeNigerianMobile(phone);
              if (n) onPhoneChange(n);
            }}
            maxLength={16}
            accessibilityLabel="Recipient mobile number"
          />
          {complete ? <Ionicons name="checkmark-circle" size={20} color={tokens.primary} style={{ marginRight: 8 }} /> : null}
          <TouchableOpacity onPress={openContacts} hitSlop={8} disabled={picking} accessibilityLabel="Choose from contacts">
            <Ionicons name="person-circle-outline" size={28} color={tokens.primary} />
          </TouchableOpacity>
        </View>
      </View>

      {invalid ? (
        <Text style={[typography.secondaryBody, { marginTop: 10, color: tokens.error }]}>
          Enter a valid 11-digit Nigerian mobile number, like 08012345678.
        </Text>
      ) : null}

      {notice ? (
        <View className="rounded-xl px-4 py-3 mt-4" style={{ backgroundColor: notice.tone === "warning" ? `${tokens.warning}1A` : tokens.card }}>
          <Text style={[typography.secondaryBody, { color: tokens.textPrimary }]}>{notice.message}</Text>
          {notice.settings ? (
            <TouchableOpacity onPress={() => Linking.openSettings().catch(() => {})} style={{ marginTop: 8 }}>
              <Text style={[typography.button, { color: tokens.primary }]}>Open Settings</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {showNetworkPicker && (
        <View className="mt-4 pt-3" style={{ borderTopWidth: 1, borderTopColor: tokens.border }}>
          {NETWORKS.map((net) => (
            <TouchableOpacity
              key={net.id}
              className="flex-row items-center px-4 py-3.5 rounded-xl"
              style={{ backgroundColor: network.id === net.id ? tokens.card : undefined }}
              onPress={() => {
                onNetworkChange(net);
                setShowNetworkPicker(false);
              }}
            >
              <View className="h-11 w-11 rounded-full mr-4 items-center justify-center" style={{ backgroundColor: net.color }}>
                <Text style={[typography.cardTitle, { fontSize: 16, color: "#fff" }]}>{net.name.charAt(0)}</Text>
              </View>
              <Text style={[typography.cardTitle, { fontSize: 18, flex: 1, color: tokens.textPrimary }]}>{net.name}</Text>
              {network.id === net.id && <Ionicons name="checkmark-circle" size={24} color={tokens.primary} />}
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* A contact with several numbers: let the customer choose which one. */}
      <Modal visible={!!choices} transparent animationType="fade" onRequestClose={() => setChoices(null)}>
        <View className="flex-1 justify-end" style={{ backgroundColor: "#00000066" }}>
          <View className="rounded-t-3xl px-6 pt-6 pb-10" style={{ backgroundColor: tokens.surface }}>
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>{choices?.name}</Text>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 4, marginBottom: 12 }]}>
              Which number should we top up?
            </Text>
            {choices?.numbers.map((n) => (
              <TouchableOpacity
                key={n.number}
                className="rounded-2xl px-4 py-4 mb-3"
                style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
                onPress={() => {
                  onPhoneChange(n.number);
                  setChoices(null);
                }}
              >
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{n.display}</Text>
                <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 2 }]}>{n.label}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={() => setChoices(null)} style={{ alignItems: "center", paddingTop: 8 }}>
              <Text style={[typography.button, { color: tokens.textSecondary }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}
