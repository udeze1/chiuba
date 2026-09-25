import { useState } from "react";
import { View, Text, TouchableOpacity, Image, ActivityIndicator, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { markLivenessVerified } from "../../lib/session";

// CBN Instant Payment Guidelines (12 March 2026) — a liveness check is
// required before an online account can move money. Sits between
// VerifyIdentityScreen (BVN/NIN) and CreatePinScreen — the account and
// session already exist by this point (see auth.ts's /auth/verify-liveness
// comment), so this screen never blocks account creation itself, only
// completion of signup. A failure here is never destructive — the user can
// always retake the selfie and try again.
export function LivenessCheckScreen({
  navigation,
  route,
}: RootStackScreenProps<"LivenessCheck">) {
  const { tokens } = useTheme();
  const { phoneNumber } = route.params;
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [selfieBase64, setSelfieBase64] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleTakeSelfie() {
    setError("");
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        "Camera access needed",
        "Chiuba needs camera access for the required identity check. Enable it in your device Settings.",
      );
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      cameraType: ImagePicker.CameraType.front,
      allowsEditing: false,
      quality: 0.7,
      base64: true,
    });

    if (result.canceled || result.assets.length === 0) return;
    const asset = result.assets[0];
    if (!asset.base64) {
      setError("Couldn't process that photo. Please try again.");
      return;
    }
    setPreviewUri(asset.uri);
    setSelfieBase64(asset.base64);
  }

  async function handleSubmit() {
    if (!selfieBase64 || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await apiRequest("/auth/verify-liveness", {
        method: "POST",
        body: { selfieImageBase64: selfieBase64 },
      });
      await markLivenessVerified();
      navigation.navigate("CreatePin", { phoneNumber });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Couldn't verify your selfie. Check your connection and try again.";
      setError(message);
      // A failed check likely means a bad capture (lighting, angle) — clear
      // the preview so the user retakes it rather than resubmitting the
      // same image that just failed.
      setPreviewUri(null);
      setSelfieBase64(null);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-6 pt-4">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="h-10 w-10 items-center justify-center"
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
        </TouchableOpacity>
      </View>

      <View className="flex-1 px-6 pt-6">
        <View className="flex-row items-center">
          <Text style={[typography.display, { color: tokens.textPrimary, marginRight: 12 }]}>
            Verify it's you
          </Text>
          <View className="h-8 w-8 rounded-full items-center justify-center" style={{ backgroundColor: tokens.primary }}>
            <Ionicons name="camera" size={18} color={tokens.onPrimary} />
          </View>
        </View>
        <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>
          As required by CBN, we need a quick selfie to confirm{"\n"}it's really you opening this account.
        </Text>

        <View className="items-center mt-10">
          <View
            className="items-center justify-center overflow-hidden"
            style={{
              width: 220,
              height: 220,
              borderRadius: 110,
              backgroundColor: tokens.card,
              borderWidth: 2,
              borderColor: previewUri ? tokens.primary : tokens.border,
            }}
          >
            {previewUri ? (
              <Image source={{ uri: previewUri }} style={{ width: 220, height: 220 }} resizeMode="cover" />
            ) : (
              <Ionicons name="person-circle-outline" size={120} color={tokens.textSecondary} />
            )}
          </View>

          <TouchableOpacity
            className="flex-row items-center rounded-full px-6 py-3 mt-6"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
            activeOpacity={0.8}
            onPress={handleTakeSelfie}
          >
            <Ionicons name="camera-outline" size={20} color={tokens.primary} />
            <Text style={[typography.button, { color: tokens.primary, marginLeft: 8 }]}>
              {previewUri ? "Retake selfie" : "Take selfie"}
            </Text>
          </TouchableOpacity>
        </View>

        {error ? (
          <Text style={[typography.secondaryBody, { color: tokens.error, marginTop: 20, textAlign: "center" }]}>
            {error}
          </Text>
        ) : null}

        <View className="flex-row items-start rounded-2xl p-5 mt-8" style={{ backgroundColor: tokens.card }}>
          <Ionicons name="shield-checkmark-outline" size={24} color={tokens.primary} style={{ marginTop: 2 }} />
          <Text style={[typography.body, { color: tokens.textPrimary, marginLeft: 12, flex: 1 }]}>
            Look straight at the camera in good lighting. Your photo is used only to confirm your identity — never shared or shown to anyone.
          </Text>
        </View>
      </View>

      <View className="px-6 pb-8">
        <TouchableOpacity
          className="rounded-full py-5 items-center"
          style={{
            backgroundColor: selfieBase64 ? tokens.primary : tokens.disabled,
            opacity: submitting ? 0.7 : 1,
            ...(selfieBase64
              ? {
                  shadowColor: tokens.primary,
                  shadowOpacity: 0.4,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 4 },
                  elevation: 6,
                }
              : {}),
          }}
          onPress={handleSubmit}
          activeOpacity={selfieBase64 ? 0.8 : 1}
          disabled={!selfieBase64 || submitting}
        >
          {submitting ? (
            <ActivityIndicator color={tokens.onPrimary} />
          ) : (
            <Text style={[typography.button, { color: selfieBase64 ? tokens.onPrimary : tokens.textSecondary }]}>
              Continue
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}
