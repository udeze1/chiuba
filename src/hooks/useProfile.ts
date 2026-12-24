import { useCallback, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { apiRequest, ApiError } from "../lib/apiClient";
import { saveDisplayName } from "../lib/session";

export type Profile = {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  address: string | null;
  occupation: string | null;
  profileImageUrl: string | null;
  accountNumber: string | null;
  memberSince: string | null;
  phoneVerified: boolean;
  emailVerified: boolean;
  bvnVerified: boolean;
  ninVerified: boolean;
  verificationLevel: number;
  verificationStatus: string;
  identityUpdatedAt: string | null;
  trustScore: number | null;
  groupsCount: number;
  transactionsCount: number;
  profileCompletionPercent: number;
};

type MeResponse = { success: boolean; profile: Profile };

// The real backing data for every "who is this user" surface in the app —
// replaces the hardcoded PROFILE/PROFILE_DATA/IDENTITY-style mock objects
// that ProfileScreen, PersonalProfileScreen, EditProfileScreen, and
// HomeScreen's header each carried independently before this pass. One
// fetch, one shape, reused everywhere via this hook (same convention as
// useWalletBalance).
export function useProfile() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async (): Promise<Profile | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<MeResponse>("/auth/me");
      setProfile(res.profile);
      // Keep the Login screen's "whose account is this" name current.
      saveDisplayName(res.profile.fullName).catch(() => undefined);
      return res.profile;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your profile.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      refetch();
    }, [refetch])
  );

  return { profile, loading, error, refetch };
}
