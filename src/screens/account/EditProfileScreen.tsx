import { useEffect, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import DateTimePicker from "@react-native-community/datetimepicker";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { useProfile } from "../../hooks/useProfile";
import { useAvatarActions } from "../../hooks/useAvatarActions";
import { UserAvatar } from "../../components/UserAvatar";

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
  tokens,
  onPress,
}: {
  label: string;
  value: string;
  note: string;
  tokens: ThemeTokens;
  onPress?: () => void;
}) {
  const Wrapper = onPress ? TouchableOpacity : View;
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
      <Wrapper
        activeOpacity={onPress ? 0.7 : undefined}
        onPress={onPress}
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
          {value}
        </Text>
        <Ionicons name={onPress ? "chevron-forward" : "lock-closed"} size={16} color={tokens.textSecondary} />
      </Wrapper>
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

// ─── Date of Birth field (real, editable — profiles.date_of_birth) ───────────
function DobField({
  value,
  onChange,
  tokens,
}: {
  value: Date | null;
  onChange: (d: Date) => void;
  tokens: ThemeTokens;
}) {
  const [showPicker, setShowPicker] = useState(false);
  return (
    <View style={{ marginBottom: 4 }}>
      <Text
        style={[typography.label, { color: tokens.primaryDark, marginBottom: 8, letterSpacing: 0.3, textTransform: "uppercase" }]}
      >
        Date of Birth
      </Text>
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => setShowPicker(true)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: tokens.card,
          borderWidth: 1.5,
          borderColor: tokens.border,
          borderRadius: 14,
          paddingHorizontal: 16,
          paddingVertical: 15,
        }}
      >
        <Ionicons name="calendar-outline" size={18} color={tokens.textSecondary} style={{ marginRight: 10 }} />
        <Text style={[typography.cardTitle, { color: value ? tokens.textPrimary : tokens.textSecondary }]}>
          {value ? value.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" }) : "Add your date of birth"}
        </Text>
      </TouchableOpacity>
      {showPicker && (
        <DateTimePicker
          value={value ?? new Date(2000, 0, 1)}
          mode="date"
          display={Platform.OS === "ios" ? "inline" : "default"}
          maximumDate={new Date()}
          onChange={(_, date) => {
            setShowPicker(Platform.OS === "ios");
            if (date) onChange(date);
          }}
        />
      )}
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
  const { profile, loading: profileLoading, refetch: refetchProfile } = useProfile();
  const { uploading, promptChange } = useAvatarActions({
    hasPhoto: !!profile?.profileImageUrl,
    onUpdated: () => refetchProfile(),
  });

  const [fullName, setFullName] = useState("");
  const [address, setAddress] = useState("");
  const [occupation, setOccupation] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState<Date | null>(null);
  const [gender, setGender] = useState<string | null>(null);
  const [seeded, setSeeded] = useState(false);
  const [saving, setSaving] = useState(false);

  // Seed local editable state once, the first time real data arrives — a
  // refetch triggered elsewhere (e.g. focus) shouldn't clobber in-progress edits.
  useEffect(() => {
    if (profile && !seeded) {
      setFullName(profile.fullName ?? "");
      setAddress(profile.address ?? "");
      setOccupation(profile.occupation ?? "");
      setDateOfBirth(profile.dateOfBirth ? new Date(profile.dateOfBirth) : null);
      setGender(profile.gender ?? null);
      setSeeded(true);
    }
  }, [profile, seeded]);

  // Stage 4 (KYC-02): once a BVN or NIN is verified, the legal name and date of birth are the VERIFIED facts. They are shown read-only; the server refuses a change too.
  const identityLocked = !!(profile?.bvnVerified || profile?.ninVerified);

  async function handleSave() {
    if (!identityLocked && !fullName.trim()) {
      Alert.alert("Full name required", "Please enter your full name.");
      return;
    }
    setSaving(true);
    try {
      await apiRequest("/auth/profile", {
        method: "PATCH",
        body: {
          ...(identityLocked ? {} : { fullName: fullName.trim(), dateOfBirth: dateOfBirth ? dateOfBirth.toISOString().slice(0, 10) : null }),
          address: address.trim() || null,
          occupation: occupation.trim() || null,
          gender: gender ?? null,
        },
      });
      await refetchProfile();
      Alert.alert("Profile Updated", "Your changes have been saved successfully.", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't save your changes. Check your connection and try again.";
      Alert.alert("Save failed", message);
    } finally {
      setSaving(false);
    }
  }

  const GENDER_OPTIONS = ["Male", "Female", "Prefer not to say"];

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
          disabled={saving}
          style={{
            backgroundColor: tokens.card,
            paddingHorizontal: 14,
            paddingVertical: 7,
            borderRadius: 20,
            opacity: saving ? 0.6 : 1,
          }}
        >
          <Text style={[typography.label, { color: tokens.primary }]}>
            {saving ? "Saving…" : "Save"}
          </Text>
        </TouchableOpacity>
      </View>

      {profileLoading && !seeded ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : (
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          style={{ flex: 1 }}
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
            <TouchableOpacity activeOpacity={0.85} onPress={promptChange} style={{ marginBottom: 14 }}>
              <UserAvatar
                name={profile?.fullName ?? "?"}
                photoUrl={profile?.profileImageUrl}
                size={88}
                editable
                loading={uploading}
              />
            </TouchableOpacity>

            <TouchableOpacity activeOpacity={0.7} onPress={promptChange}>
              <Text style={[typography.label, { color: tokens.primary }]}>
                Change Photo
              </Text>
            </TouchableOpacity>
          </View>

          {/* Editable fields */}
          <SectionCard title="Personal Details" tokens={tokens}>
            {identityLocked ? (
              <>
                <LockedField
                  label="Full Name"
                  value={profile?.fullName ?? "—"}
                  note="Confirmed during identity verification. If it is wrong, tap to contact support."
                  onPress={() => navigation.navigate("ContactSupport", { topic: "Account & Profile" })}
                  tokens={tokens}
                />
                <LockedField
                  label="Date of Birth"
                  value={profile?.dateOfBirth ? new Date(profile.dateOfBirth).toISOString().slice(0, 10) : "—"}
                  note="Confirmed during identity verification. If it is wrong, tap to contact support."
                  onPress={() => navigation.navigate("ContactSupport", { topic: "Account & Profile" })}
                  tokens={tokens}
                />
              </>
            ) : (
              <>
                <EditField
                  label="Full Name"
                  value={fullName}
                  onChangeText={setFullName}
                  placeholder="Enter your full name"
                  tokens={tokens}
                />
                <DobField value={dateOfBirth} onChange={setDateOfBirth} tokens={tokens} />
              </>
            )}
            <View>
              <Text style={[typography.label, { color: tokens.primaryDark, marginBottom: 8, letterSpacing: 0.3, textTransform: "uppercase" }]}>
                Gender
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {GENDER_OPTIONS.map((option) => {
                  const selected = gender === option;
                  return (
                    <TouchableOpacity
                      key={option}
                      activeOpacity={0.7}
                      onPress={() => setGender(option)}
                      style={{
                        flex: 1,
                        paddingVertical: 12,
                        borderRadius: 14,
                        alignItems: "center",
                        backgroundColor: selected ? tokens.primaryLight : tokens.card,
                        borderWidth: 1.5,
                        borderColor: selected ? tokens.primary : tokens.border,
                      }}
                    >
                      <Text style={[typography.caption, { color: selected ? tokens.primaryDark : tokens.textSecondary, textAlign: "center" }]}>
                        {option}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
            <EditField
              label="Occupation"
              value={occupation}
              onChangeText={setOccupation}
              placeholder="What do you do?"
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

          {/* Locked fields — phone/email double as login identity, so they
              route to their own dedicated, more careful change flows rather
              than a plain text field; BVN never leaves verified state once set. */}
          <SectionCard title="Login & Identity" tokens={tokens}>
            <LockedField
              label="Phone Number"
              value={profile?.phone ?? "—"}
              note="Tap to change your phone number"
              onPress={() => navigation.navigate("ChangePhone")}
              tokens={tokens}
            />
            <LockedField
              label="Email Address"
              value={profile?.email ?? "Not set"}
              note="Tap to change your email address"
              onPress={() => navigation.navigate("ChangeEmail")}
              tokens={tokens}
            />
            <LockedField
              label="Bank Verification Number (BVN)"
              value={profile?.bvnVerified ? "Verified" : profile?.ninVerified ? "Verified (NIN)" : "Not linked yet"}
              note="Contact support to update your BVN"
              tokens={tokens}
            />
          </SectionCard>

          {/* Save button */}
          <TouchableOpacity
            onPress={handleSave}
            activeOpacity={0.8}
            disabled={saving}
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
              opacity: saving ? 0.7 : 1,
            }}
          >
            {saving ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text style={[typography.button, { color: tokens.onPrimary }]}>
                Save Changes
              </Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}
