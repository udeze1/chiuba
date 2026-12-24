import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system/legacy";
import { apiRequest, ApiError } from "./apiClient";
import { prepareImage, ImagePrepError } from "./imagePrep";
import { expoEngine } from "./imagePrepExpo";

// The avatars bucket accepts at most 3 MB per file and a full-resolution phone photo can exceed that, so the picture is prepared on the phone first (same automatic
// resize/re-encode as the liveness selfie, a smaller profile-picture ladder).
const AVATAR_LADDER = [{ maxDimension: 800, compress: 0.8 }, { maxDimension: 800, compress: 0.65 }, { maxDimension: 640, compress: 0.55 }] as const;
const AVATAR_MAX_BYTES = 1_500_000;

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

  const contentType = "image/jpeg";                       // the prepared picture is always a JPEG, whatever the camera or gallery format was

  let prepared;
  try {
    prepared = await prepareImage(asset.uri, expoEngine, { ladder: AVATAR_LADDER, maxBytes: AVATAR_MAX_BYTES });
  } catch (err) {
    throw new AvatarUploadError(err instanceof ImagePrepError ? err.message : "We couldn't prepare that photo. Please choose another one.");
  }

  try {
    const { uploadUrl, path } = await apiRequest<{ uploadUrl: string; path: string }>(
      `/auth/avatar-upload-url?contentType=${encodeURIComponent(contentType)}`
    );

    const fileResponse = await fetch(prepared.uri);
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
  } finally {
    FileSystem.deleteAsync(prepared.uri, { idempotent: true }).catch(() => undefined);   // temporary prepared copy is not kept
  }
}

export async function removeAvatar(): Promise<void> {
  await apiRequest("/auth/avatar", { method: "DELETE" });
}
