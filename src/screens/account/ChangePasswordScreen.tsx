import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

export function ChangePasswordScreen({
  navigation,
}: RootStackScreenProps<"ChangePassword">) {
  const { tokens } = useTheme();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const handleUpdate = () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      Alert.alert("Error", "Please fill in all fields.");
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert("Error", "New passwords do not match.");
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert("Error", "Password must be at least 8 characters.");
      return;
    }
    Alert.alert("Password Updated", "Your password has been changed successfully.", [
      { text: "OK", onPress: () => navigation.goBack() },
    ]);
  };

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text
            style={[typography.screenTitle, { color: tokens.primaryDark }]}
          >
            Change Password
          </Text>
        </View>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {/* Shield Icon */}
        <View className="items-center pt-6 pb-4">
          <View
            className="h-16 w-16 rounded-full items-center justify-center mb-4"
            style={{ backgroundColor: tokens.card }}
          >
            <Ionicons name="shield-outline" size={32} color={tokens.primaryDark} />
          </View>
          <Text
            style={[typography.body, { color: tokens.textSecondary, textAlign: "center", paddingHorizontal: 40, marginBottom: 16 }]}
          >
            Your security matters to us. Choose a password you'll remember.
          </Text>
          <View
            className="flex-row items-center rounded-full px-4 py-2"
            style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
          >
            <Ionicons
              name="time-outline"
              size={16}
              color={tokens.textSecondary}
              style={{ marginRight: 6 }}
            />
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
              Last changed 3 months ago
            </Text>
          </View>
        </View>

        <View className="px-5 pt-4">
          {/* Current Password */}
          <View className="mb-5">
            <Text
              style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 8 }]}
            >
              Current Password
            </Text>
            <View
              className="flex-row items-center rounded-xl px-4"
              style={{
                borderWidth: 1,
                borderColor: tokens.border,
                backgroundColor: tokens.surface,
              }}
            >
              <TextInput
                value={currentPassword}
                onChangeText={setCurrentPassword}
                placeholder="Enter current password"
                placeholderTextColor={tokens.textSecondary}
                secureTextEntry={!showCurrent}
                className="flex-1 py-4"
                style={[typography.cardTitle, { color: tokens.textPrimary }]}
              />
              <TouchableOpacity
                onPress={() => setShowCurrent(!showCurrent)}
                hitSlop={8}
              >
                <Ionicons
                  name={showCurrent ? "eye-off-outline" : "eye-outline"}
                  size={22}
                  color={tokens.textSecondary}
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* New Password */}
          <View className="mb-5">
            <Text
              style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 8 }]}
            >
              New Password
            </Text>
            <View
              className="flex-row items-center rounded-xl px-4"
              style={{
                borderWidth: 1,
                borderColor: tokens.border,
                backgroundColor: tokens.surface,
              }}
            >
              <TextInput
                value={newPassword}
                onChangeText={setNewPassword}
                placeholder="At least 8 characters"
                placeholderTextColor={tokens.textSecondary}
                secureTextEntry={!showNew}
                className="flex-1 py-4"
                style={[typography.cardTitle, { color: tokens.textPrimary }]}
              />
              <TouchableOpacity
                onPress={() => setShowNew(!showNew)}
                hitSlop={8}
              >
                <Ionicons
                  name={showNew ? "eye-off-outline" : "eye-outline"}
                  size={22}
                  color={tokens.textSecondary}
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Confirm New Password */}
          <View className="mb-8">
            <Text
              style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 8 }]}
            >
              Confirm New Password
            </Text>
            <View
              className="flex-row items-center rounded-xl px-4"
              style={{
                borderWidth: 1,
                borderColor: tokens.border,
                backgroundColor: tokens.surface,
              }}
            >
              <TextInput
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder="Re-enter new password"
                placeholderTextColor={tokens.textSecondary}
                secureTextEntry={!showConfirm}
                className="flex-1 py-4"
                style={[typography.cardTitle, { color: tokens.textPrimary }]}
              />
              <TouchableOpacity
                onPress={() => setShowConfirm(!showConfirm)}
                hitSlop={8}
              >
                <Ionicons
                  name={showConfirm ? "eye-off-outline" : "eye-outline"}
                  size={22}
                  color={tokens.textSecondary}
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Update Password Button */}
          <TouchableOpacity
            onPress={handleUpdate}
            activeOpacity={0.8}
            className="rounded-full py-4 items-center mb-4"
            style={{ backgroundColor: tokens.primary }}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>
              Update Password
            </Text>
          </TouchableOpacity>

          <Text
            style={[typography.secondaryBody, { color: tokens.textSecondary, textAlign: "center" }]}
          >
            Forgot your current password? Contact support for help.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
