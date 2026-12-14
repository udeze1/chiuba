import { useState } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { UserAvatar } from "./UserAvatar";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";
import { inviteCardModel, type GroupInvite } from "../lib/groupInvites";

// One pending group invitation: who invited you, to which group, on what terms, and Accept / Decline. Shared by the home screen (where it
// sits directly below the balance card, details folded away until asked for) and the full invitations screen (details always open).
// What is shown and which buttons exist is decided by inviteCardModel() (src/lib/groupInvites.ts, tested); this only draws it.
export function GroupInviteCard({
  invite, onAccept, onDecline, busy, tokens, collapsible = false,
}: {
  invite: GroupInvite;
  onAccept: () => void;
  onDecline: () => void;
  busy: boolean;
  tokens: ThemeTokens;
  collapsible?: boolean;
}) {
  const [open, setOpen] = useState(!collapsible);
  const m = inviteCardModel(invite, { collapsible, open });

  return (
    <View className="rounded-2xl p-5 mb-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
      <View className="flex-row items-center mb-3">
        <Ionicons name="people-circle-outline" size={28} color={tokens.primary} />
        <View className="ml-3 flex-1">
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary }]}>{m.title}</Text>
          {m.location ? <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>{m.location}</Text> : null}
        </View>
      </View>

      <Text style={[typography.secondaryBody, { marginBottom: 4, color: tokens.primaryDark }]}>{m.amountLine}</Text>

      {m.termLines.map((line) => (
        <Text key={line} style={[typography.secondaryBody, { marginBottom: 2, color: tokens.textSecondary }]}>{line}</Text>
      ))}

      <View className="flex-row items-center" style={{ marginTop: 4, marginBottom: m.showDetailsToggle ? 8 : 16 }}>
        <View className="mr-2">
          <UserAvatar name={invite.invitedByName} photoUrl={invite.invitedByAvatarUrl} size={22} />
        </View>
        <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>{m.invitedByLine}</Text>
      </View>

      {m.showDetailsToggle ? (
        <TouchableOpacity activeOpacity={0.7} onPress={() => setOpen((v) => !v)} style={{ marginBottom: 14 }}>
          <Text style={[typography.label, { color: tokens.primary }]}>{m.detailsToggleLabel}</Text>
        </TouchableOpacity>
      ) : null}

      {m.closedMessage ? (
        <Text style={[typography.secondaryBody, { marginBottom: 12, color: tokens.error }]}>{m.closedMessage}</Text>
      ) : null}

      <View className="flex-row" style={{ gap: 10 }}>
        {m.showAccept ? (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={onAccept}
            disabled={busy}
            className="flex-1 items-center"
            style={{ backgroundColor: tokens.primary, borderRadius: 12, paddingVertical: 12, opacity: busy ? 0.6 : 1 }}
          >
            {busy ? <ActivityIndicator color={tokens.onPrimary} size="small" /> : <Text style={[typography.label, { color: tokens.onPrimary }]}>Accept</Text>}
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={onDecline}
          disabled={busy}
          className="flex-1 items-center"
          style={{ backgroundColor: tokens.surface, borderRadius: 12, paddingVertical: 12, borderWidth: 1, borderColor: tokens.border, opacity: busy ? 0.6 : 1 }}
        >
          <Text style={[typography.label, { color: tokens.primaryDark }]}>{m.declineLabel}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
