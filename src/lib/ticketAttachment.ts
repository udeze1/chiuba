import { Alert } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { apiRequest } from "./apiClient";
import { ALLOWED_ATTACHMENT_MIME_TYPES, checkTicketAttachment } from "./ticketAttachmentRules";

// Shared by Contact Support (attach while creating a ticket) and Ticket Detail
// (attach later). Uses the existing backend flow unchanged:
//   GET  /support/upload-url        -> signed upload URL for the private bucket
//   PUT  <signed url>               -> the file itself
//   POST /support/tickets/:id/attachments -> records it (ownership-checked server side)

export type PickedAttachment = {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
};

// Opens the file picker. Returns null if the user cancelled or the file breaks
// the rules (in which case the customer is told why).
export async function pickTicketAttachment(): Promise<PickedAttachment | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ALLOWED_ATTACHMENT_MIME_TYPES,
    copyToCacheDirectory: true,
  });
  if (result.canceled || !result.assets?.[0]) return null;

  const file = result.assets[0];
  const problem = checkTicketAttachment({ mimeType: file.mimeType, size: file.size });
  if (problem) {
    Alert.alert("Can't attach this file", problem);
    return null;
  }
  return { uri: file.uri, name: file.name, mimeType: file.mimeType!, size: file.size ?? 0 };
}

// Throws on any failure — callers decide how to present it.
export async function uploadTicketAttachment(ticketId: string, attachment: PickedAttachment): Promise<void> {
  const { uploadUrl, path } = await apiRequest<{ uploadUrl: string; path: string }>(
    `/support/upload-url?contentType=${encodeURIComponent(attachment.mimeType)}`,
  );

  const fileResponse = await fetch(attachment.uri);
  const blob = await fileResponse.blob();
  const putResult = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": attachment.mimeType },
    body: blob,
  });
  if (!putResult.ok) throw new Error("Upload failed");

  await apiRequest(`/support/tickets/${ticketId}/attachments`, {
    method: "POST",
    body: { fileUrl: path, fileType: attachment.mimeType },
  });
}
