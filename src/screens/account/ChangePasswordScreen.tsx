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

export function ChangePasswordScreen({
  navigation,
}: RootStackScreenProps<"ChangePassword">) {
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
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text
            className="text-xl font-bold"
            style={{ color: "#0B5D2A", fontStyle: "italic" }}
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
            style={{ backgroundColor: "#EAF9EF" }}
          >
            <Ionicons name="shield-outline" size={32} color="#0B5D2A" />
          </View>
          <Text
            className="text-[15px] text-center px-10 mb-4"
            style={{ color: "#6B7280" }}
          >
            Your security matters to us. Choose a password you'll remember.
          </Text>
          <View
            className="flex-row items-center rounded-full px-4 py-2"
            style={{ backgroundColor: "#F3F4F6" }}
          >
            <Ionicons
              name="time-outline"
              size={16}
              color="#6B7280"
              style={{ marginRight: 6 }}
            />
            <Text className="text-[13px]" style={{ color: "#6B7280" }}>
              Last changed 3 months ago
            </Text>
          </View>
        </View>

        <View className="px-5 pt-4">
          {/* Current Password */}
          <View className="mb-5">
            <Text
              className="text-[15px] font-bold mb-2"
              style={{ color: "#1F2937" }}
            >
              Current Password
            </Text>
            <View
              className="flex-row items-center rounded-xl px-4"
              style={{
                borderWidth: 1,
                borderColor: "#D4F0DD",
                backgroundColor: "#FFFFFF",
              }}
            >
              <TextInput
                value={currentPassword}
                onChangeText={setCurrentPassword}
                placeholder="Enter current password"
                placeholderTextColor="#9CA3AF"
                secureTextEntry={!showCurrent}
                className="flex-1 py-4 text-[16px]"
                style={{ color: "#1F2937" }}
              />
              <TouchableOpacity
                onPress={() => setShowCurrent(!showCurrent)}
                hitSlop={8}
              >
                <Ionicons
                  name={showCurrent ? "eye-off-outline" : "eye-outline"}
                  size={22}
                  color="#9CA3AF"
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* New Password */}
          <View className="mb-5">
            <Text
              className="text-[15px] font-bold mb-2"
              style={{ color: "#1F2937" }}
            >
              New Password
            </Text>
            <View
              className="flex-row items-center rounded-xl px-4"
              style={{
                borderWidth: 1,
                borderColor: "#D4F0DD",
                backgroundColor: "#FFFFFF",
              }}
            >
              <TextInput
                value={newPassword}
                onChangeText={setNewPassword}
                placeholder="At least 8 characters"
                placeholderTextColor="#9CA3AF"
                secureTextEntry={!showNew}
                className="flex-1 py-4 text-[16px]"
                style={{ color: "#1F2937" }}
              />
              <TouchableOpacity
                onPress={() => setShowNew(!showNew)}
                hitSlop={8}
              >
                <Ionicons
                  name={showNew ? "eye-off-outline" : "eye-outline"}
                  size={22}
                  color="#9CA3AF"
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Confirm New Password */}
          <View className="mb-8">
            <Text
              className="text-[15px] font-bold mb-2"
              style={{ color: "#1F2937" }}
            >
              Confirm New Password
            </Text>
            <View
              className="flex-row items-center rounded-xl px-4"
              style={{
                borderWidth: 1,
                borderColor: "#D4F0DD",
                backgroundColor: "#FFFFFF",
              }}
            >
              <TextInput
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder="Re-enter new password"
                placeholderTextColor="#9CA3AF"
                secureTextEntry={!showConfirm}
                className="flex-1 py-4 text-[16px]"
                style={{ color: "#1F2937" }}
              />
              <TouchableOpacity
                onPress={() => setShowConfirm(!showConfirm)}
                hitSlop={8}
              >
                <Ionicons
                  name={showConfirm ? "eye-off-outline" : "eye-outline"}
                  size={22}
                  color="#9CA3AF"
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Update Password Button */}
          <TouchableOpacity
            onPress={handleUpdate}
            activeOpacity={0.8}
            className="rounded-2xl py-4 items-center mb-4"
            style={{ backgroundColor: "#07B33B" }}
          >
            <Text className="text-[17px] font-bold text-white">
              Update Password
            </Text>
          </TouchableOpacity>

          <Text
            className="text-[13px] text-center"
            style={{ color: "#6B7280" }}
          >
            Forgot your current password? Contact support for help.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
