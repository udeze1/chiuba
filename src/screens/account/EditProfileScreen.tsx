import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

const PROFILE_DATA = {
  name: "Emeka Okafor",
  initials: "EO",
  phone: "+234 901 234 5678",
  email: "emeka.okafor@email.com",
  dateOfBirth: "July 10, 1992",
  bvn: "1234",
  address: "Lagos, Nigeria",
};

// ─── Editable field ───────────────────────────────────────────────────────────
function EditField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  autoCapitalize,
}: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "email-address" | "phone-pad";
  autoCapitalize?: "none" | "sentences" | "words";
}) {
  return (
    <View style={{ marginBottom: 4 }}>
      <Text
        style={{
          fontSize: 12,
          fontWeight: "700",
          color: "#0B5D2A",
          marginBottom: 8,
          letterSpacing: 0.3,
          textTransform: "uppercase",
        }}
      >
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#9CA3AF"
        keyboardType={keyboardType ?? "default"}
        autoCapitalize={autoCapitalize ?? "words"}
        style={{
          backgroundColor: "#EAF9EF",
          borderWidth: 1.5,
          borderColor: "#D4F0DD",
          borderRadius: 14,
          paddingHorizontal: 16,
          paddingVertical: 15,
          fontSize: 16,
          fontWeight: "600",
          color: "#1F2937",
        }}
      />
    </View>
  );
}

// ─── Locked (read-only) field ─────────────────────────────────────────────────
function LockedField({
  label,
  value,
  note,
  masked,
}: {
  label: string;
  value: string;
  note: string;
  masked?: boolean;
}) {
  return (
    <View style={{ marginBottom: 4 }}>
      <Text
        style={{
          fontSize: 12,
          fontWeight: "700",
          color: "#0B5D2A",
          marginBottom: 8,
          letterSpacing: 0.3,
          textTransform: "uppercase",
        }}
      >
        {label}
      </Text>
      <View
        style={{
          backgroundColor: "#F3F4F6",
          borderWidth: 1.5,
          borderColor: "#E5E7EB",
          borderRadius: 14,
          paddingHorizontal: 16,
          paddingVertical: 15,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Text style={{ fontSize: 16, fontWeight: "600", color: "#9CA3AF" }}>
          {masked ? "••••••••" + value : value}
        </Text>
        <Ionicons name="lock-closed" size={16} color="#D1D5DB" />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 6 }}>
        <Ionicons name="information-circle-outline" size={13} color="#07B33B" />
        <Text
          style={{ fontSize: 12, color: "#07B33B", fontWeight: "500", marginLeft: 4 }}
        >
          {note}
        </Text>
      </View>
    </View>
  );
}

// ─── Section card wrapper ─────────────────────────────────────────────────────
function SectionCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View style={{ marginBottom: 20 }}>
      <Text
        style={{
          fontSize: 15,
          fontWeight: "800",
          color: "#1F2937",
          marginBottom: 12,
          paddingHorizontal: 4,
        }}
      >
        {title}
      </Text>
      <View
        style={{
          backgroundColor: "#fff",
          borderRadius: 18,
          padding: 18,
          gap: 16,
          shadowColor: "#000",
          shadowOpacity: 0.05,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 3 },
          elevation: 3,
        }}
      >
        {children}
      </View>
    </View>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────
export function EditProfileScreen({
  navigation,
}: RootStackScreenProps<"EditProfile">) {
  const [fullName, setFullName] = useState(PROFILE_DATA.name);
  const [email, setEmail] = useState(PROFILE_DATA.email);
  const [address, setAddress] = useState(PROFILE_DATA.address);

  function handleSave() {
    Alert.alert("Profile Updated", "Your changes have been saved successfully.");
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
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={26} color="#111827" />
        </TouchableOpacity>

        <Text style={{ fontSize: 18, fontWeight: "800", color: "#0B5D2A" }}>
          Edit Profile
        </Text>

        <TouchableOpacity
          onPress={handleSave}
          hitSlop={8}
          activeOpacity={0.7}
          style={{
            backgroundColor: "#EAF9EF",
            paddingHorizontal: 14,
            paddingVertical: 7,
            borderRadius: 20,
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: "700", color: "#07B33B" }}>
            Save
          </Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
        >
          {/* Avatar card */}
          <View
            style={{
              backgroundColor: "#fff",
              borderRadius: 20,
              padding: 24,
              alignItems: "center",
              marginBottom: 20,
              shadowColor: "#000",
              shadowOpacity: 0.05,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }}
          >
            {/* Avatar circle */}
            <View style={{ marginBottom: 14 }}>
              <View
                style={{
                  width: 88,
                  height: 88,
                  borderRadius: 44,
                  backgroundColor: "#EAF9EF",
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 2,
                  borderColor: "#D4F0DD",
                }}
              >
                <Text
                  style={{ fontSize: 28, fontWeight: "800", color: "#0B5D2A", letterSpacing: 1 }}
                >
                  {PROFILE_DATA.initials}
                </Text>
              </View>
              {/* Camera overlay */}
              <View
                style={{
                  position: "absolute",
                  bottom: 0,
                  right: 0,
                  width: 28,
                  height: 28,
                  borderRadius: 14,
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

            <TouchableOpacity activeOpacity={0.7}>
              <Text style={{ fontSize: 14, fontWeight: "700", color: "#07B33B" }}>
                Change Photo
              </Text>
            </TouchableOpacity>
            <TouchableOpacity activeOpacity={0.7} style={{ marginTop: 4 }}>
              <Text style={{ fontSize: 13, color: "#9CA3AF" }}>Remove Photo</Text>
            </TouchableOpacity>
          </View>

          {/* Editable fields */}
          <SectionCard title="Personal Details">
            <EditField
              label="Full Name"
              value={fullName}
              onChangeText={setFullName}
              placeholder="Enter your full name"
            />
            <EditField
              label="Email Address"
              value={email}
              onChangeText={setEmail}
              placeholder="Add email for receipts and updates"
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <EditField
              label="Address"
              value={address}
              onChangeText={setAddress}
              placeholder="Street, City, State"
            />
          </SectionCard>

          {/* Locked fields */}
          <SectionCard title="Locked Information">
            <LockedField
              label="Phone Number"
              value={PROFILE_DATA.phone}
              note="Contact support to change phone number"
            />
            <LockedField
              label="Date of Birth"
              value={PROFILE_DATA.dateOfBirth}
              note="Cannot be changed"
            />
            <LockedField
              label="Bank Verification Number (BVN)"
              value={PROFILE_DATA.bvn}
              note="Contact support to update BVN"
              masked
            />
          </SectionCard>

          {/* Save button */}
          <TouchableOpacity
            onPress={handleSave}
            activeOpacity={0.8}
            style={{
              backgroundColor: "#07B33B",
              borderRadius: 18,
              paddingVertical: 18,
              alignItems: "center",
              shadowColor: "#07B33B",
              shadowOpacity: 0.4,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
              elevation: 6,
            }}
          >
            <Text style={{ fontSize: 17, fontWeight: "800", color: "#fff" }}>
              Save Changes
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
