import { useCallback, useRef, useState } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { apiRequest } from "../lib/apiClient";
import { HOME_GROUP_CARD_TITLE } from "../constants/groupLabels";
import { buildHomeGroupCard, loadHomeGroupData, type HomeGroupData } from "../lib/homeGroupCard";

type CardView = { state: "loading" } | { state: "error" } | { state: "ready"; data: HomeGroupData };

// The group card on Home. It loads its own data, so it never delays the balance card and its failure stays inside it.
// What it shows is decided in src/lib/homeGroupCard.ts; this only loads on focus and draws.
export function HomeGroupCard() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { tokens } = useTheme();
  const [view, setView] = useState<CardView>({ state: "loading" });
  const latestLoad = useRef(0);

  // While reloading after a good answer the old card stays up (no flicker). An older, slower answer is ignored.
  const load = useCallback(() => {
    const id = ++latestLoad.current;
    setView((v) => (v.state === "error" ? { state: "loading" } : v));
    loadHomeGroupData((path) => apiRequest(path))
      .then((data) => { if (id === latestLoad.current) setView({ state: "ready", data }); })
      .catch(() => { if (id === latestLoad.current) setView({ state: "error" }); });
  }, []);

  useFocusEffect(load);

  const model = view.state === "ready" ? buildHomeGroupCard(view.data, new Date()) : null;
  const cardStyle = { backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border };

  const title = (
    <View className="flex-row items-center">
      <Ionicons name="people-circle-outline" size={18} color={tokens.primary} />
      <Text style={[typography.label, { marginLeft: 6, color: tokens.primaryDark }]}>{HOME_GROUP_CARD_TITLE}</Text>
    </View>
  );

  const button = (label: string, onPress: () => void) => (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={onPress}
      className="items-center"
      style={{ backgroundColor: tokens.primary, borderRadius: 12, paddingVertical: 10, marginTop: 10 }}
    >
      <Text style={[typography.label, { color: tokens.onPrimary }]}>{label}</Text>
    </TouchableOpacity>
  );

  if (!model) {
    return (
      <View className="rounded-2xl p-4" style={[cardStyle, { minHeight: 120 }]}>
        {title}
        <View className="flex-1 items-center justify-center">
          {view.state === "error" ? (
            <>
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>Couldn't load your group.</Text>
              <TouchableOpacity activeOpacity={0.7} onPress={load} hitSlop={8} style={{ marginTop: 6 }}>
                <Text style={[typography.label, { color: tokens.primary }]}>Try again</Text>
              </TouchableOpacity>
            </>
          ) : (
            <ActivityIndicator color={tokens.primary} />
          )}
        </View>
      </View>
    );
  }

  if (model.kind === "intro") {
    const learnMore = () => navigation.navigate("SavingPurpose");
    return (
      <TouchableOpacity accessible={false} activeOpacity={0.8} onPress={learnMore} className="rounded-2xl p-4" style={cardStyle}>
        {title}
        <Text style={[typography.cardTitle, { marginTop: 6, color: tokens.textPrimary }]}>How group saving works</Text>
        {button("Learn more", learnMore)}
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      accessible={false}
      activeOpacity={0.8}
      onPress={() => navigation.navigate("GroupDashboard", { groupId: model.groupId })}
      className="rounded-2xl p-4"
      style={cardStyle}
    >
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center">
          {title}
          {model.roundLine ? (
            <Text style={[typography.caption, { marginLeft: 8, color: tokens.textSecondary }]}>{model.roundLine}</Text>
          ) : null}
        </View>
        {model.showSeeAll ? (
          <TouchableOpacity
            activeOpacity={0.7}
            hitSlop={8}
            onPress={() => navigation.navigate("MainTabs", { screen: "Profile", params: undefined })}
          >
            <Text style={[typography.caption, { color: tokens.primary }]}>See all groups &gt;</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View className="flex-row items-center justify-between" style={{ marginTop: 6, gap: 10 }}>
        <Text numberOfLines={1} style={[typography.cardTitle, { flex: 1, color: tokens.textPrimary }]}>{model.name}</Text>
        {model.amountLine ? (
          <Text style={[typography.body, { fontWeight: "600", color: tokens.textPrimary }]}>{model.amountLine}</Text>
        ) : null}
      </View>

      {model.detailLine ? (
        <View className="flex-row items-center justify-between" style={{ marginTop: 2, gap: 10 }}>
          <View className="flex-row items-center" style={{ flexShrink: 1 }}>
            {model.paid ? (
              <Ionicons name="checkmark-circle" size={16} color={tokens.primary} style={{ marginRight: 4 }} />
            ) : null}
            <Text numberOfLines={1} style={[typography.secondaryBody, { flexShrink: 1, color: tokens.textSecondary }]}>
              {model.detailLine}
            </Text>
          </View>
          {model.nextDueLine ? (
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>{model.nextDueLine}</Text>
          ) : null}
        </View>
      ) : null}

      {model.canContribute ? button("Contribute", () => navigation.navigate("AddMoneyGroup", { groupId: model.groupId })) : null}
    </TouchableOpacity>
  );
}
