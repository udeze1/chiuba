import * as ImagePicker from "expo-image-picker";
import { apiRequest, ApiError } from "./apiClient";

export type AvatarPickSource = "camera" | "gallery";

export class AvatarUploadError extends Error {}

async function pickImage(source: AvatarPickSource): Promise<ImagePicker.ImagePickerAsset | null> {
  const permission =
    source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

  if (!permission.granted) {
    throw new AvatarUploadError(
      source === "camera"
        ? "Camera access is off for Chiuba. Enable it in your device Settings to take a photo."
        : "Photo library access is off for Chiuba. Enable it in your device Settings to choose a photo."
    );
  }

  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.8,
  };

  const result = source === "camera"
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);

  if (result.canceled || result.assets.length === 0) return null;
  return result.assets[0];
}

// Same signed-upload-URL PUT pattern already established for support ticket
// attachments (ContactSupportScreen) — fetch the local file into a Blob,
// PUT it to the server-issued signed URL, then confirm the path server-side
// so it's persisted to the user's profile.
export async function pickAndUploadAvatar(source: AvatarPickSource): Promise<string | null> {
  const asset = await pickImage(source);
  if (!asset) return null;

  const contentType = asset.mimeType && ["image/png", "image/jpeg", "image/jpg"].includes(asset.mimeType)
    ? asset.mimeType
    : "image/jpeg";

  try {
    const { uploadUrl, path } = await apiRequest<{ uploadUrl: string; path: string }>(
      `/auth/avatar-upload-url?contentType=${encodeURIComponent(contentType)}`
    );

    const fileResponse = await fetch(asset.uri);
    const blob = await fileResponse.blob();
    const putResult = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: blob,
    });
    if (!putResult.ok) throw new AvatarUploadError("Upload failed — check your connection and try again.");

    const { profileImageUrl } = await apiRequest<{ profileImageUrl: string }>("/auth/avatar", {
      method: "PATCH",
      body: { path },
    });
    return profileImageUrl;
  } catch (err) {
    if (err instanceof AvatarUploadError) throw err;
    const message = err instanceof ApiError ? err.message : "Couldn't upload your photo. Check your connection and try again.";
    throw new AvatarUploadError(message);
  }
}

export async function removeAvatar(): Promise<void> {
  await apiRequest("/auth/avatar", { method: "DELETE" });
}
