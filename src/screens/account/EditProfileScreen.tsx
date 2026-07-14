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
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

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
  tokens,
}: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "email-address" | "phone-pad";
  autoCapitalize?: "none" | "sentences" | "words";
  tokens: ThemeTokens;
}) {
  return (
    <View style={{ marginBottom: 4 }}>
      <Text
        style={[
          typography.label,
          {
            color: tokens.primaryDark,
            marginBottom: 8,
            letterSpacing: 0.3,
            textTransform: "uppercase",
          },
        ]}
      >
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={tokens.textSecondary}
        keyboardType={keyboardType ?? "default"}
        autoCapitalize={autoCapitalize ?? "words"}
        style={[
          typography.cardTitle,
          {
            backgroundColor: tokens.card,
            borderWidth: 1.5,
            borderColor: tokens.border,
            borderRadius: 14,
            paddingHorizontal: 16,
            paddingVertical: 15,
            color: tokens.textPrimary,
          },
        ]}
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
  tokens,
}: {
  label: string;
  value: string;
  note: string;
  masked?: boolean;
  tokens: ThemeTokens;
}) {
  return (
    <View style={{ marginBottom: 4 }}>
      <Text
        style={[
          typography.label,
          {
            color: tokens.primaryDark,
            marginBottom: 8,
            letterSpacing: 0.3,
            textTransform: "uppercase",
          },
        ]}
      >
        {label}
      </Text>
      <View
        style={{
          backgroundColor: tokens.background,
          borderWidth: 1.5,
          borderColor: tokens.border,
          borderRadius: 14,
          paddingHorizontal: 16,
          paddingVertical: 15,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Text style={[typography.cardTitle, { color: tokens.textSecondary }]}>
          {masked ? "••••••••" + value : value}
        </Text>
        <Ionicons name="lock-closed" size={16} color={tokens.textSecondary} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 6 }}>
        <Ionicons name="information-circle-outline" size={13} color={tokens.primary} />
        <Text
          style={[typography.caption, { color: tokens.primary, marginLeft: 4 }]}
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
  tokens,
}: {
  title: string;
  children: React.ReactNode;
  tokens: ThemeTokens;
}) {
  return (
    <View style={{ marginBottom: 20 }}>
      <Text
        style={[
          typography.sectionTitle,
          { fontSize: 15, lineHeight: 20, color: tokens.textPrimary, marginBottom: 12, paddingHorizontal: 4 },
        ]}
      >
        {title}
      </Text>
      <View
        style={{
          backgroundColor: tokens.surface,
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
  const { tokens } = useTheme();
  const [fullName, setFullName] = useState(PROFILE_DATA.name);
  const [email, setEmail] = useState(PROFILE_DATA.email);
  const [address, setAddress] = useState(PROFILE_DATA.address);

  function handleSave() {
    Alert.alert("Profile Updated", "Your changes have been saved successfully.");
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: tokens.surface,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          hitSlop={8}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
        </TouchableOpacity>

        <Text style={[typography.screenTitle, { color: tokens.primaryDark, fontSize: 18 }]}>
          Edit Profile
        </Text>

        <TouchableOpacity
          onPress={handleSave}
          hitSlop={8}
          activeOpacity={0.7}
          style={{
            backgroundColor: tokens.card,
            paddingHorizontal: 14,
            paddingVertical: 7,
            borderRadius: 20,
          }}
        >
          <Text style={[typography.label, { color: tokens.primary }]}>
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
              backgroundColor: tokens.surface,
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
                  backgroundColor: tokens.card,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 2,
                  borderColor: tokens.border,
                }}
              >
                <Text
                  style={[typography.display, { fontSize: 28, lineHeight: 32, color: tokens.primaryDark, letterSpacing: 1 }]}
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
                  backgroundColor: tokens.primary,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 2,
                  borderColor: tokens.surface,
                }}
              >
                <Ionicons name="camera" size={13} color={tokens.onPrimary} />
              </View>
            </View>

            <TouchableOpacity activeOpacity={0.7}>
              <Text style={[typography.label, { color: tokens.primary }]}>
                Change Photo
              </Text>
            </TouchableOpacity>
            <TouchableOpacity activeOpacity={0.7} style={{ marginTop: 4 }}>
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>Remove Photo</Text>
            </TouchableOpacity>
          </View>

          {/* Editable fields */}
          <SectionCard title="Personal Details" tokens={tokens}>
            <EditField
              label="Full Name"
              value={fullName}
              onChangeText={setFullName}
              placeholder="Enter your full name"
              tokens={tokens}
            />
            <EditField
              label="Email Address"
              value={email}
              onChangeText={setEmail}
              placeholder="Add email for receipts and updates"
              keyboardType="email-address"
              autoCapitalize="none"
              tokens={tokens}
            />
            <EditField
              label="Address"
              value={address}
              onChangeText={setAddress}
              placeholder="Street, City, State"
              tokens={tokens}
            />
          </SectionCard>

          {/* Locked fields */}
          <SectionCard title="Locked Information" tokens={tokens}>
            <LockedField
              label="Phone Number"
              value={PROFILE_DATA.phone}
              note="Contact support to change phone number"
              tokens={tokens}
            />
            <LockedField
              label="Date of Birth"
              value={PROFILE_DATA.dateOfBirth}
              note="Cannot be changed"
              tokens={tokens}
            />
            <LockedField
              label="Bank Verification Number (BVN)"
              value={PROFILE_DATA.bvn}
              note="Contact support to update BVN"
              masked
              tokens={tokens}
            />
          </SectionCard>

          {/* Save button */}
          <TouchableOpacity
            onPress={handleSave}
            activeOpacity={0.8}
            style={{
              backgroundColor: tokens.primary,
              borderRadius: 18,
              paddingVertical: 18,
              alignItems: "center",
              shadowColor: tokens.primary,
              shadowOpacity: 0.4,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
              elevation: 6,
            }}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>
              Save Changes
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
