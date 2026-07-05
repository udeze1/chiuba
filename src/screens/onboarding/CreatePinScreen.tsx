import { useState, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

const PIN_LENGTH = 4;

function PinRow({
  label,
  value,
  onChange,
  onComplete,
  inputRefs,
}: {
  label: string;
  value: string[];
  onChange: (digits: string[]) => void;
  onComplete?: () => void;
  inputRefs: React.MutableRefObject<(TextInput | null)[]>;
}) {
  function handleChange(text: string, index: number) {
    if (!/^\d*$/.test(text)) return;
    const next = [...value];
    next[index] = text.slice(-1);
    onChange(next);
    if (text && index < PIN_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
    if (text && index === PIN_LENGTH - 1) {
      onComplete?.();
    }
  }

  function handleKeyPress(key: string, index: number) {
    if (key === "Backspace" && !value[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
      const next = [...value];
      next[index - 1] = "";
      onChange(next);
    }
  }

  return (
    <View>
      <Text className="text-lg font-bold text-gray-900 mb-4">{label}</Text>
      <View className="flex-row gap-3">
        {value.map((digit, i) => (
          <View key={i} className="relative">
            <TextInput
              ref={(ref) => {
                inputRefs.current[i] = ref;
              }}
              className={`h-16 w-14 rounded-2xl text-center text-2xl font-bold border-2 ${
                digit
                  ? "border-green-500 bg-green-50"
                  : "border-gray-200 bg-gray-50"
              }`}
              style={{ color: "transparent" }}
              keyboardType="number-pad"
              maxLength={1}
              value={digit}
              onChangeText={(text) => handleChange(text, i)}
              onKeyPress={({ nativeEvent }) =>
                handleKeyPress(nativeEvent.key, i)
              }
              selectTextOnFocus
              secureTextEntry
            />
            {digit ? (
              <View
                className="absolute"
                style={{
                  top: "50%",
                  left: "50%",
                  marginTop: -5,
                  marginLeft: -5,
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: "#111",
                }}
                pointerEvents="none"
              />
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

export function CreatePinScreen({
  navigation,
}: RootStackScreenProps<"CreatePin">) {
  const [pin, setPin] = useState<string[]>(Array(PIN_LENGTH).fill(""));
  const [confirmPin, setConfirmPin] = useState<string[]>(
    Array(PIN_LENGTH).fill("")
  );
  const [error, setError] = useState("");

  const pinRefs = useRef<(TextInput | null)[]>([]);
  const confirmRefs = useRef<(TextInput | null)[]>([]);

  const isComplete =
    pin.every((d) => d !== "") && confirmPin.every((d) => d !== "");

  function handleContinue() {
    if (!isComplete) return;
    if (pin.join("") !== confirmPin.join("")) {
      setError("PINs do not match");
      setConfirmPin(Array(PIN_LENGTH).fill(""));
      confirmRefs.current[0]?.focus();
      return;
    }
    navigation.reset({
      index: 0,
      routes: [{ name: "MainTabs" }],
    });
  }

  return (
    <SafeAreaView className="flex-1 bg-white">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="px-6 pt-4">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="h-10 w-10 items-center justify-center"
          >
            <Ionicons name="arrow-back" size={26} color="#111" />
          </TouchableOpacity>
        </View>

        <View className="flex-1 px-6 pt-6">
          <View className="flex-row items-center justify-between">
            <Text className="text-3xl font-bold text-gray-900">
              Create your PIN
            </Text>
            <View className="h-11 w-11 rounded-xl bg-green-500 items-center justify-center">
              <Ionicons name="lock-closed" size={22} color="#fff" />
            </View>
          </View>
          <Text className="text-base text-gray-500 mt-3">
            Create a 4-digit PIN to secure{"\n"}your Chiuba account.
          </Text>

          <View className="mt-8">
            <PinRow
              label="Create PIN"
              value={pin}
              onChange={(digits) => {
                setPin(digits);
                setError("");
              }}
              onComplete={() => confirmRefs.current[0]?.focus()}
              inputRefs={pinRefs}
            />
          </View>

          <View className="mt-8">
            <PinRow
              label="Confirm PIN"
              value={confirmPin}
              onChange={(digits) => {
                setConfirmPin(digits);
                setError("");
              }}
              inputRefs={confirmRefs}
            />
          </View>

          {error ? (
            <Text className="text-red-500 text-sm mt-4">{error}</Text>
          ) : null}
        </View>

        <View className="px-6 pb-8">
          <TouchableOpacity
            className={`rounded-2xl py-5 items-center ${
              isComplete ? "bg-green-500" : "bg-gray-200"
            }`}
            style={
              isComplete
                ? {
                    shadowColor: "#07B33B",
                    shadowOpacity: 0.4,
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 },
                    elevation: 6,
                  }
                : undefined
            }
            onPress={handleContinue}
            activeOpacity={isComplete ? 0.8 : 1}
          >
            <Text
              className={`text-lg font-bold ${
                isComplete ? "text-white" : "text-gray-400"
              }`}
            >
              Continue
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
