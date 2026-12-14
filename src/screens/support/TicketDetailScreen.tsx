import { useCallback, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Linking,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { pickTicketAttachment, uploadTicketAttachment } from "../../lib/ticketAttachment";

type Message = {
  id: string;
  sender_id: string;
  sender_type: "user" | "agent";
  message: string;
  created_at: string;
};

type Attachment = {
  id: string;
  file_type: string | null;
  signedUrl: string | null;
  created_at: string;
};

type Chargeback = {
  id: string;
  status: string;
  amount: number | null;
  resolution_notes: string | null;
  resolved_at: string | null;
};

type TicketDetail = {
  id: string;
  ref: string;
  subject: string;
  description: string;
  displayStatus: "Open" | "In Progress" | "Resolved" | "Closed";
  ticket_type: string;
  created_at: string;
};

type TicketDetailResponse = {
  ticket: TicketDetail;
  messages: Message[];
  attachments: Attachment[];
  chargeback: Chargeback | null;
};

function statusColor(status: string, tokens: ThemeTokens): string {
  switch (status) {
    case "Open": return tokens.primary;
    case "In Progress": return "#1D4ED8";
    case "Resolved": return tokens.success;
    case "Closed": return tokens.textSecondary;
    default: return tokens.textSecondary;
  }
}

function MessageBubble({ message, tokens }: { message: Message; tokens: ThemeTokens }) {
  const isUser = message.sender_type === "user";
  const time = new Date(message.created_at).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" });
  return (
    <View
      style={{
        alignSelf: isUser ? "flex-end" : "flex-start",
        maxWidth: "82%",
        marginBottom: 12,
      }}
    >
      <View
        className="px-4 py-3 rounded-2xl"
        style={{
          backgroundColor: isUser ? tokens.primary : tokens.surface,
          borderWidth: isUser ? 0 : 1,
          borderColor: tokens.border,
          borderBottomRightRadius: isUser ? 4 : 16,
          borderBottomLeftRadius: isUser ? 16 : 4,
        }}
      >
        {!isUser && (
          <Text style={[typography.smallLabel, { fontSize: 11, marginBottom: 3, color: tokens.primary }]}>
            SUPPORT AGENT
          </Text>
        )}
        <Text style={[typography.body, { color: isUser ? tokens.onPrimary : tokens.textPrimary }]}>
          {message.message}
        </Text>
      </View>
      <Text style={[typography.caption, { marginTop: 4, color: tokens.textSecondary, textAlign: isUser ? "right" : "left" }]}>
        {time}
      </Text>
    </View>
  );
}

export function TicketDetailScreen({ navigation, route }: RootStackScreenProps<"TicketDetail">) {
  const { tokens } = useTheme();
  const { ticketId } = route.params;

  const [data, setData] = useState<TicketDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [attaching, setAttaching] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<TicketDetailResponse>(`/support/tickets/${ticketId}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load this ticket. Check your connection.");
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const handleSend = async () => {
    if (!reply.trim() || !data) return;
    setSending(true);
    try {
      await apiRequest(`/support/tickets/${ticketId}/messages`, {
        method: "POST",
        body: { message: reply.trim() },
      });
      setReply("");
      await load(); // refetch so the new message (and any status change) is reflected
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't send your reply. Try again.";
      Alert.alert("Message not sent", message);
    } finally {
      setSending(false);
    }
  };

  // Adds a screenshot/receipt to this existing ticket (the "add it later from the
  // ticket" path Contact Support promises when its first upload fails). Same
  // rules and backend flow as attaching while creating a ticket.
  const handleAttach = async () => {
    if (attaching) return;
    const picked = await pickTicketAttachment();
    if (!picked) return;
    setAttaching(true);
    try {
      await uploadTicketAttachment(ticketId, picked);
      await load(); // shows the new attachment in the list below
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't upload that file. Check your connection and try again.";
      Alert.alert("Attachment not added", message);
    } finally {
      setAttaching(false);
    }
  };

  const isClosed = data?.ticket.displayStatus === "Closed";

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 20}
      >
        {/* Header */}
        <View
          className="flex-row items-center px-5 pt-2 pb-4"
          style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}
        >
          <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
            <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
          </TouchableOpacity>
          <View className="flex-1 ml-3">
            <Text style={[typography.cardTitle, { fontSize: 16, color: tokens.primaryDark }]} numberOfLines={1}>
              {data?.ticket.subject ?? "Ticket"}
            </Text>
            {data && (
              <Text style={[typography.caption, { color: tokens.textSecondary }]}>
                {data.ticket.ref}
              </Text>
            )}
          </View>
          {data && (
            <View
              className="px-2.5 py-1 rounded-full"
              style={{ backgroundColor: `${statusColor(data.ticket.displayStatus, tokens)}26` }}
            >
              <Text style={[typography.smallLabel, { fontSize: 12, color: statusColor(data.ticket.displayStatus, tokens) }]}>
                {data.ticket.displayStatus}
              </Text>
            </View>
          )}
        </View>

        {loading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color={tokens.primary} />
          </View>
        ) : error || !data ? (
          <View className="flex-1 items-center justify-center px-8">
            <Ionicons name="cloud-offline-outline" size={40} color={tokens.disabled} />
            <Text style={[typography.cardTitle, { marginTop: 16, color: tokens.textSecondary, textAlign: "center" }]}>
              {error ?? "Ticket not found"}
            </Text>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={load}
              className="mt-4 px-5 py-2.5 rounded-full"
              style={{ backgroundColor: tokens.primary }}
            >
              <Text style={[typography.button, { color: tokens.onPrimary }]}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <ScrollView
              className="flex-1"
              contentContainerStyle={{ padding: 20, paddingBottom: 12 }}
              showsVerticalScrollIndicator={false}
            >
              {/* Original request */}
              <View
                className="p-4 rounded-2xl mb-4"
                style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
              >
                <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
                  {data.ticket.ticket_type}
                </Text>
                <Text style={[typography.body, { marginTop: 6, color: tokens.textPrimary }]}>
                  {data.ticket.description}
                </Text>
              </View>

              {/* Attachments */}
              {data.attachments.length > 0 && (
                <View className="mb-4">
                  <Text style={[typography.smallLabel, { marginBottom: 8, letterSpacing: 1, color: tokens.textSecondary }]}>
                    ATTACHMENTS
                  </Text>
                  {data.attachments.map((a) => (
                    <TouchableOpacity
                      key={a.id}
                      activeOpacity={0.7}
                      disabled={!a.signedUrl}
                      onPress={() => a.signedUrl && Linking.openURL(a.signedUrl)}
                      className="flex-row items-center px-4 py-3 mb-2 rounded-xl"
                      style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
                    >
                      <Ionicons
                        name={a.file_type === "application/pdf" ? "document-text-outline" : "image-outline"}
                        size={20}
                        color={tokens.primary}
                      />
                      <Text style={[typography.body, { marginLeft: 10, color: tokens.textPrimary, flex: 1 }]} numberOfLines={1}>
                        {a.file_type === "application/pdf" ? "Document" : "Image"} attachment
                      </Text>
                      <Ionicons name="open-outline" size={18} color={tokens.textSecondary} />
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {/* Chargeback status, if this ticket has one */}
              {data.chargeback && (
                <View
                  className="p-4 rounded-2xl mb-4"
                  style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
                >
                  <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.primaryDark }]}>
                    Dispute case: {data.chargeback.status}
                  </Text>
                  {data.chargeback.resolution_notes && (
                    <Text style={[typography.secondaryBody, { marginTop: 4, color: tokens.textSecondary }]}>
                      {data.chargeback.resolution_notes}
                    </Text>
                  )}
                </View>
              )}

              {/* Message thread */}
              {data.messages.map((m) => (
                <MessageBubble key={m.id} message={m} tokens={tokens} />
              ))}
            </ScrollView>

            {/* Reply box */}
            {isClosed ? (
              <View className="px-5 py-4" style={{ borderTopWidth: 1, borderTopColor: tokens.border }}>
                <Text style={[typography.secondaryBody, { textAlign: "center", color: tokens.textSecondary }]}>
                  This ticket is closed and can no longer receive replies.
                </Text>
              </View>
            ) : (
              <View
                className="flex-row items-end px-4 py-3"
                style={{ borderTopWidth: 1, borderTopColor: tokens.border, backgroundColor: tokens.background }}
              >
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={handleAttach}
                  disabled={attaching || sending}
                  accessibilityRole="button"
                  accessibilityLabel="Attach a screenshot or receipt"
                  className="w-12 h-12 rounded-full items-center justify-center mr-2"
                  style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border, opacity: attaching || sending ? 0.5 : 1 }}
                >
                  {attaching ? (
                    <ActivityIndicator color={tokens.primary} size="small" />
                  ) : (
                    <Ionicons name="attach" size={22} color={tokens.primary} />
                  )}
                </TouchableOpacity>
                <View
                  className="flex-1 px-4 py-3 rounded-2xl mr-3"
                  style={{ borderWidth: 1.5, borderColor: tokens.border, backgroundColor: tokens.surface, maxHeight: 120 }}
                >
                  <TextInput
                    multiline
                    placeholder="Type a reply..."
                    placeholderTextColor={tokens.textSecondary}
                    value={reply}
                    onChangeText={setReply}
                    style={[typography.body, { color: tokens.textPrimary }]}
                  />
                </View>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={handleSend}
                  disabled={sending || !reply.trim()}
                  className="w-12 h-12 rounded-full items-center justify-center"
                  style={{ backgroundColor: tokens.primary, opacity: sending || !reply.trim() ? 0.5 : 1 }}
                >
                  {sending ? (
                    <ActivityIndicator color={tokens.onPrimary} size="small" />
                  ) : (
                    <Ionicons name="send" size={18} color={tokens.onPrimary} />
                  )}
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
