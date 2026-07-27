import { useState, useCallback } from "react";
import { Alert } from "react-native";
import { pickAndUploadAvatar, removeAvatar, AvatarUploadError } from "../lib/avatarUpload";

// Shared "change my photo" flow (camera / gallery / remove), reused by
// ProfileScreen, PersonalProfileScreen, and EditProfileScreen so the
// pick -> upload -> error/retry -> persisted-state behavior only exists once.
export function useAvatarActions(opts: { hasPhoto: boolean; onUpdated: (url: string | null) => void }) {
  const [uploading, setUploading] = useState(false);

  const upload = useCallback(
    async (source: "camera" | "gallery") => {
      setUploading(true);
      try {
        const url = await pickAndUploadAvatar(source);
        if (url) opts.onUpdated(url);
      } catch (err) {
        const message = err instanceof AvatarUploadError ? err.message : "Something went wrong. Please try again.";
        Alert.alert("Couldn't update photo", message);
      } finally {
        setUploading(false);
      }
    },
    [opts]
  );

  const remove = useCallback(async () => {
    setUploading(true);
    try {
      await removeAvatar();
      opts.onUpdated(null);
    } catch {
      Alert.alert("Couldn't remove photo", "Check your connection and try again.");
    } finally {
      setUploading(false);
    }
  }, [opts]);

  const promptChange = useCallback(() => {
    const buttons: { text: string; style?: "cancel" | "destructive"; onPress?: () => void }[] = [
      { text: "Take Photo", onPress: () => upload("camera") },
      { text: "Choose from Gallery", onPress: () => upload("gallery") },
    ];
    if (opts.hasPhoto) {
      buttons.push({ text: "Remove Photo", style: "destructive", onPress: remove });
    }
    buttons.push({ text: "Cancel", style: "cancel" });
    Alert.alert("Profile Photo", "Update how you appear across CHiUBA.", buttons);
  }, [opts.hasPhoto, upload, remove]);

  return { uploading, promptChange };
}
