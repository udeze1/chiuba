import { useState, useRef, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

const OTP_LENGTH = 6;
// Dev/mock-mode only: the backend's /auth/request-otp always returns this
// fixed code (see backend/src/routes/auth.ts). There's no account row yet
// for a brand-new signup, so /auth/verify-otp can't be called here — it
// looks the user up by phone, which only exists after /auth/register runs
// at the end of this flow (CreatePinScreen). This check is replaced by a
// real server-verified OTP once NODE_ENV=production turns on Supabase's
// passwordless phone+OTP path.
const MOCK_OTP = "000000";

export function VerifyNumberScreen({
  navigation,
  route,
}: RootStackScreenProps<"VerifyNumber">) {
  const { phoneNumber } = route.params;
  const [otp, setOtp] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [timer, setTimer] = useState(45);
  const inputRefs = useRef<(TextInput | null)[]>([]);

  const isComplete = otp.every((d) => d !== "");

  useEffect(() => {
    if (timer <= 0) return;
    const id = setInterval(() => setTimer((t) => t - 1), 1000);
    return () => clearInterval(id);
  }, [timer]);

  function handleChange(text: string, index: number) {
    if (!/^\d*$/.test(text)) return;
    const next = [...otp];
    next[index] = text.slice(-1);
    setOtp(next);
    if (text && index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handleKeyPress(key: string, index: number) {
    if (key === "Backspace" && !otp[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
      const next = [...otp];
      next[index - 1] = "";
      setOtp(next);
    }
  }

  const minutes = Math.floor(timer / 60);
  const seconds = timer % 60;
  const timeStr = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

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
          <Text className="text-3xl font-bold text-gray-900">
            Verify your number
          </Text>
          <Text className="text-base text-gray-500 mt-3">
            Enter the 6-digit code sent{"\n"}to {phoneNumber}
          </Text>

          <View className="flex-row justify-between mt-8 px-2">
            {otp.map((digit, i) => (
              <TextInput
                key={i}
                ref={(ref) => {
                  inputRefs.current[i] = ref;
                }}
                className={`h-16 w-14 rounded-2xl text-center text-2xl font-bold border-2 ${
                  digit
                    ? "border-green-500 bg-green-50"
                    : "border-gray-200 bg-gray-50"
                }`}
                style={{ color: "#111" }}
                keyboardType="number-pad"
                maxLength={1}
                value={digit}
                onChangeText={(text) => handleChange(text, i)}
                onKeyPress={({ nativeEvent }) =>
                  handleKeyPress(nativeEvent.key, i)
                }
                selectTextOnFocus
              />
            ))}
          </View>

          <View className="items-center mt-6">
            {timer > 0 ? (
              <Text className="text-sm text-green-500 font-medium">
                Resend code in {timeStr}
              </Text>
            ) : (
              <TouchableOpacity onPress={() => setTimer(45)}>
                <Text className="text-sm text-green-500 font-semibold">
                  Resend Code
                </Text>
              </TouchableOpacity>
            )}
          </View>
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
            onPress={() => {
              if (!isComplete) return;
              if (otp.join("") !== MOCK_OTP) {
                Alert.alert("Incorrect code", `Use ${MOCK_OTP} in development mode.`);
                return;
              }
              navigation.navigate("VerifyIdentity", { phoneNumber });
            }}
            activeOpacity={isComplete ? 0.8 : 1}
          >
            <Text
              className={`text-lg font-bold ${
                isComplete ? "text-white" : "text-gray-400"
              }`}
            >
              Verify Number
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
