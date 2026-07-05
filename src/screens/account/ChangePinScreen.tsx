import { useState, useCallback } from "react";
import { View, Text, TouchableOpacity, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

export function ChangePinScreen({
  navigation,
}: RootStackScreenProps<"ChangePin">) {
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [isConfirming, setIsConfirming] = useState(false);
  const [savedPin, setSavedPin] = useState("");

  const currentPin = isConfirming ? confirmPin : pin;

  const handlePress = useCallback(
    (digit: string) => {
      if (currentPin.length >= 4) return;

      const newPin = currentPin + digit;

      if (isConfirming) {
        setConfirmPin(newPin);
        if (newPin.length === 4) {
          if (newPin === savedPin) {
            Alert.alert("PIN Updated", "Your PIN has been changed successfully.", [
              { text: "OK", onPress: () => navigation.goBack() },
            ]);
          } else {
            Alert.alert("PIN Mismatch", "PINs do not match. Please try again.", [
              {
                text: "OK",
                onPress: () => {
                  setPin("");
                  setConfirmPin("");
                  setIsConfirming(false);
                  setSavedPin("");
                },
              },
            ]);
          }
        }
      } else {
        setPin(newPin);
        if (newPin.length === 4) {
          setSavedPin(newPin);
          setTimeout(() => {
            setIsConfirming(true);
          }, 150);
        }
      }
    },
    [currentPin, isConfirming, savedPin, navigation]
  );

  const handleDelete = useCallback(() => {
    if (isConfirming) {
      setConfirmPin((prev) => prev.slice(0, -1));
    } else {
      setPin((prev) => prev.slice(0, -1));
    }
  }, [isConfirming]);

  return (
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => {
            if (isConfirming) {
              setIsConfirming(false);
              setConfirmPin("");
              setPin("");
              setSavedPin("");
            } else {
              navigation.goBack();
            }
          }}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text
            className="text-xl font-bold"
            style={{ color: "#0B5D2A" }}
          >
            Change PIN
          </Text>
        </View>
      </View>

      <View className="flex-1 justify-between">
        <View className="items-center pt-12">
          <Text
            className="text-[18px] font-semibold mb-8"
            style={{ color: "#1F2937" }}
          >
            {isConfirming ? "Confirm your 4-digit PIN" : "Enter new 4-digit PIN"}
          </Text>

          {/* PIN Dots */}
          <View className="flex-row items-center mb-12">
            {[0, 1, 2, 3].map((i) => (
              <View
                key={i}
                className="mx-3 h-5 w-5 rounded-full"
                style={{
                  backgroundColor:
                    i < currentPin.length ? "#07B33B" : "transparent",
                  borderWidth: 2,
                  borderColor:
                    i < currentPin.length ? "#07B33B" : "#D1D5DB",
                }}
              />
            ))}
          </View>
        </View>

        {/* Keypad */}
        <View className="px-10 pb-10">
          {[
            ["1", "2", "3"],
            ["4", "5", "6"],
            ["7", "8", "9"],
            ["", "0", "del"],
          ].map((row, rowIndex) => (
            <View key={rowIndex} className="flex-row justify-between mb-4">
              {row.map((key, keyIndex) => {
                if (key === "") {
                  return <View key={keyIndex} className="h-16 w-20" />;
                }
                if (key === "del") {
                  return (
                    <TouchableOpacity
                      key={keyIndex}
                      onPress={handleDelete}
                      activeOpacity={0.7}
                      className="h-16 w-20 items-center justify-center"
                    >
                      <Ionicons
                        name="backspace-outline"
                        size={28}
                        color="#1F2937"
                      />
                    </TouchableOpacity>
                  );
                }
                return (
                  <TouchableOpacity
                    key={keyIndex}
                    onPress={() => handlePress(key)}
                    activeOpacity={0.7}
                    className="h-16 w-20 rounded-2xl items-center justify-center"
                    style={{ backgroundColor: "#F3F4F6" }}
                  >
                    <Text
                      className="text-2xl font-bold"
                      style={{ color: "#1F2937" }}
                    >
                      {key}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </View>
      </View>
    </SafeAreaView>
  );
}
