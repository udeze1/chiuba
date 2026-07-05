import {
  View,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  Modal,
  FlatList,
  TextInput,
  Keyboard,
  Platform,
  Dimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useState, useEffect, useRef } from "react";
import { NIGERIAN_BANKS } from "../data/mockData";

const SCREEN_H = Dimensions.get("window").height;
// Minimum gap between the top of the sheet and the top of the screen
const MIN_TOP_GAP = 90;

type Props = {
  visible: boolean;
  onClose: () => void;
  onSelect: (bank: { code: string; name: string }) => void;
};

export function BankPickerModal({ visible, onClose, onSelect }: Props) {
  const [search, setSearch] = useState("");
  const [kbHeight, setKbHeight] = useState(0);
  const inputRef = useRef<TextInput>(null);

  // Reset state every time the sheet closes
  useEffect(() => {
    if (!visible) {
      setSearch("");
      setKbHeight(0);
    }
  }, [visible]);

  // Auto-focus search after the slide-in animation settles
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => inputRef.current?.focus(), 350);
    return () => clearTimeout(t);
  }, [visible]);

  // ── Keyboard height tracking ──────────────────────────────────────────────
  // iOS fires "Will" events before the animation, giving a smooth lift.
  // Android fires "Did" events after the keyboard is fully up.
  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKbHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKbHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // ── Dynamic sheet sizing ──────────────────────────────────────────────────
  // maxHeight shrinks as the keyboard rises so the sheet always fits above it.
  // marginBottom lifts the sheet above the keyboard.
  // Together they ensure: top_of_sheet >= MIN_TOP_GAP from screen top.
  const sheetMaxH = SCREEN_H - MIN_TOP_GAP - kbHeight;

  const filtered = NIGERIAN_BANKS.filter((b) =>
    b.name.toLowerCase().includes(search.toLowerCase())
  );

  function handleClose() {
    Keyboard.dismiss();
    onClose();
  }

  function handleSelect(bank: { code: string; name: string }) {
    Keyboard.dismiss();
    onSelect(bank);
    setSearch("");
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      // Android: let the modal cover the status bar so the overlay looks correct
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
        {/* Dark overlay — tap to dismiss */}
        <TouchableWithoutFeedback onPress={handleClose}>
          <View
            style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
          />
        </TouchableWithoutFeedback>

        {/* ── Bottom sheet ───────────────────────────────────────────────── */}
        {/* marginBottom pushes the sheet up above the keyboard.             */}
        {/* maxHeight shrinks so the sheet never clips off the top.          */}
        <View
          style={{
            backgroundColor: "#fff",
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            maxHeight: sheetMaxH,
            marginBottom: kbHeight,
            overflow: "hidden",
          }}
        >
          {/* Handle */}
          <View
            style={{ alignItems: "center", paddingTop: 12, paddingBottom: 6 }}
          >
            <View
              style={{
                width: 36,
                height: 4,
                borderRadius: 2,
                backgroundColor: "#E5E7EB",
              }}
            />
          </View>

          {/* Header */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 20,
              paddingTop: 6,
              paddingBottom: 14,
            }}
          >
            <Text
              style={{ fontSize: 19, fontWeight: "800", color: "#0B5D2A" }}
            >
              Select Bank
            </Text>
            <TouchableOpacity
              onPress={handleClose}
              hitSlop={8}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: "#F3F4F6",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="close" size={20} color="#374151" />
            </TouchableOpacity>
          </View>

          {/* ── Search input ──────────────────────────────────────────────── */}
          {/* keyboardShouldPersistTaps is on FlatList, but we also need the  */}
          {/* input to stay focused while the user scrolls results.           */}
          <View
            style={{
              marginHorizontal: 16,
              marginBottom: search.length > 0 ? 6 : 12,
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: "#EAF9EF",
              borderRadius: 16,
              paddingHorizontal: 16,
              paddingVertical: 14,
              borderWidth: 1.5,
              borderColor: "#D4F0DD",
            }}
          >
            <Ionicons name="search" size={18} color="#07B33B" />
            <TextInput
              ref={inputRef}
              style={{
                flex: 1,
                marginLeft: 10,
                fontSize: 16,
                fontWeight: "600",
                color: "#1F2937",
                padding: 0,
              }}
              placeholder="Search banks…"
              placeholderTextColor="#9CA3AF"
              value={search}
              // onChangeText updates `filtered` synchronously — no submit needed
              onChangeText={setSearch}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              // Keep keyboard visible when user taps a result (handled by FlatList)
              blurOnSubmit={false}
            />
            {search.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  setSearch("");
                  inputRef.current?.focus();
                }}
                hitSlop={8}
              >
                <Ionicons name="close-circle" size={18} color="#9CA3AF" />
              </TouchableOpacity>
            )}
          </View>

          {/* Results count — only shown while searching */}
          {search.length > 0 && (
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: "#6B7280",
                paddingHorizontal: 20,
                marginBottom: 8,
              }}
            >
              {filtered.length > 0
                ? `${filtered.length} bank${filtered.length !== 1 ? "s" : ""} found`
                : "No banks match your search"}
            </Text>
          )}

          {/* ── Bank list ─────────────────────────────────────────────────── */}
          {/* keyboardShouldPersistTaps="always" lets the user tap a bank     */}
          {/* row without first having to dismiss the keyboard.               */}
          {/* keyboardDismissMode="none" prevents dragging from closing kb.   */}
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.code}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="none"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingBottom: 36,
            }}
            renderItem={({ item }) => (
              <TouchableOpacity
                onPress={() => handleSelect(item)}
                activeOpacity={0.7}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingHorizontal: 14,
                  paddingVertical: 13,
                  marginBottom: 6,
                  borderRadius: 14,
                  backgroundColor: "#EAF9EF",
                  borderWidth: 1,
                  borderColor: "#D4F0DD",
                }}
              >
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    backgroundColor: "#fff",
                    alignItems: "center",
                    justifyContent: "center",
                    marginRight: 14,
                    borderWidth: 1,
                    borderColor: "#D4F0DD",
                  }}
                >
                  <Ionicons name="business" size={18} color="#07B33B" />
                </View>
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: "700",
                    color: "#1F2937",
                    flex: 1,
                  }}
                >
                  {item.name}
                </Text>
                <Ionicons name="chevron-forward" size={16} color="#07B33B" />
              </TouchableOpacity>
            )}
            ListEmptyComponent={
              <View
                style={{ alignItems: "center", paddingVertical: 40 }}
              >
                <Ionicons name="search-outline" size={40} color="#D1D5DB" />
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: "600",
                    color: "#9CA3AF",
                    marginTop: 12,
                  }}
                >
                  No banks found
                </Text>
                <Text
                  style={{
                    fontSize: 13,
                    color: "#B0B7C3",
                    marginTop: 4,
                  }}
                >
                  Try a different search term
                </Text>
              </View>
            }
          />
        </View>
      </View>
    </Modal>
  );
}
