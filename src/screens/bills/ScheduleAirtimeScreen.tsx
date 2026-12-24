import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, ScrollView, KeyboardAvoidingView, Platform, ActivityIndicator, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import DateTimePicker from "@react-native-community/datetimepicker";
import { InlineBanner } from "../../components/bills/InlineBanner";
import { NETWORKS, AIRTIME_AMOUNTS } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { radius } from "../../theme/spacing";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { isAuthorisationCancelled } from "../../lib/transactionAuth";
import { normalizeNigerianMobile } from "../../lib/phoneNumber";
import { describePaymentError } from "../../lib/billErrors";
import { generateIdempotencyKey } from "../../lib/idempotency";
import { useProfile } from "../../hooks/useProfile";

// Scheduled airtime, minimum customer journey (the backend, its authorisation rule and its notifications already existed; there was simply no screen).
//   * Creating a schedule is a payment instruction: the customer approves it ONCE with their Transaction PIN / biometric, bound to this exact number, network, amount and time.
//   * There is no "edit": changing the number, network, amount or time means cancelling and scheduling again, which asks for a fresh approval.
//   * When the time comes the system runs it WITHOUT asking again, but only if the stored schedule is exactly what was approved.
// One screen: schedule form on top, your upcoming schedules below (with Cancel). Not a general recurring-payments feature: one airtime top-up at one future time.
type Schedule = { id: string; phone: string; network: string; amount: number; scheduled_for: string; status: string; failure_reason?: string | null };
const MIN_AIRTIME = 50, MAX_AIRTIME = 50_000;
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const STATUS_TEXT: Record<string, string> = { pending: "Scheduled", executed: "Done", failed: "Didn't go through", cancelled: "Cancelled" };

export function ScheduleAirtimeScreen({ navigation }: RootStackScreenProps<"ScheduleAirtime">) {
  const { tokens } = useTheme();
  const { profile } = useProfile();
  const [network, setNetwork] = useState(NETWORKS[0]);
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [when, setWhen] = useState<Date>(() => new Date(Date.now() + 24 * 3_600_000));
  const [picker, setPicker] = useState<null | "date" | "time">(null);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ tone: "warning" | "error"; message: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [list, setList] = useState<Schedule[] | null>(null);
  const attemptKey = useRef(generateIdempotencyKey());

  useEffect(() => { if (profile?.phone && !phone) setPhone(profile.phone); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [profile?.phone]);
  const load = useCallback(() => { apiRequest<{ scheduledPayments: Schedule[] }>("/utilities/airtime/schedule").then(r => setList(r.scheduledPayments)).catch(() => setList([])); }, []);
  useEffect(() => { load(); }, [load]);

  const value = amount ?? (Number(custom) || 0);

  async function schedule() {
    setBanner(null); setDone(null);
    const normalized = normalizeNigerianMobile(phone);
    if (!normalized) { setBanner({ tone: "warning", message: "Enter a valid Nigerian mobile number (e.g. 08012345678)." }); return; }
    if (value < MIN_AIRTIME || value > MAX_AIRTIME) { setBanner({ tone: "warning", message: `Airtime must be between ₦${MIN_AIRTIME} and ₦${MAX_AIRTIME.toLocaleString()}.` }); return; }
    if (when.getTime() <= Date.now() + 60_000) { setBanner({ tone: "warning", message: "Pick a time in the future." }); return; }
    setSaving(true);
    try {
      const scheduledFor = when.toISOString();
      await apiRequest("/utilities/airtime/schedule", {
        method: "POST",
        authorise: { purpose: "airtime_schedule", title: "You are scheduling airtime", amountLabel: "₦" + value.toLocaleString("en-NG"), subtitle: `${network.name} for ${normalized}, ${fmtWhen(scheduledFor)}` },
        body: { phone: normalized, amount: value, network: network.name.toUpperCase(), scheduledFor, idempotencyKey: attemptKey.current },
      });
      attemptKey.current = generateIdempotencyKey();                                   // the next schedule is a new instruction
      setDone(`Done. ₦${value.toLocaleString("en-NG")} airtime for ${normalized} will be bought on ${fmtWhen(scheduledFor)}. You won't need to confirm again.`);
      setAmount(null); setCustom(""); load();
    } catch (err) {
      if (isAuthorisationCancelled(err)) return;                                       // backed out of the approval: nothing was created
      if (err instanceof ApiError) attemptKey.current = generateIdempotencyKey();      // settled by the server: a retry is a new instruction (no answer at all keeps the same key, so a retry cannot duplicate)
      setBanner(describePaymentError(err));
    } finally { setSaving(false); }
  }

  function cancel(s: Schedule) {
    Alert.alert("Cancel this schedule?", `₦${Number(s.amount).toLocaleString("en-NG")} ${s.network} airtime for ${s.phone}, ${fmtWhen(s.scheduled_for)}.`, [
      { text: "Keep it", style: "cancel" },
      { text: "Cancel schedule", style: "destructive", onPress: () => { apiRequest(`/utilities/airtime/schedule/${s.id}`, { method: "DELETE" }).then(load).catch(e => setBanner(describePaymentError(e))); } },
    ]);
  }

  const card = { backgroundColor: tokens.card, borderWidth: 1.5, borderColor: tokens.border, borderRadius: radius.lg, padding: 16, marginBottom: 14 } as const;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingVertical: 14 }}>
          <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={10} accessibilityLabel="Back"><Ionicons name="arrow-back" size={24} color={tokens.textPrimary} /></TouchableOpacity>
          <Text style={[typography.screenTitle, { color: tokens.primaryDark, marginLeft: 14 }]}>Schedule airtime</Text>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          {banner ? <InlineBanner tone={banner.tone} message={banner.message} /> : null}
          {done ? <View style={{ ...card, borderColor: tokens.primary }}><Text style={[typography.body, { color: tokens.textPrimary }]}>{done}</Text></View> : null}

          <View style={card}>
            <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>Network</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
              {NETWORKS.map(n => { const on = n.id === network.id; return (
                <TouchableOpacity key={n.id} onPress={() => setNetwork(n)} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={{ paddingVertical: 10, paddingHorizontal: 16, borderRadius: radius.md, borderWidth: 1.5, borderColor: on ? tokens.primary : tokens.border, backgroundColor: on ? tokens.surface : "transparent" }}>
                  <Text style={[typography.label, { color: on ? tokens.primaryDark : tokens.textPrimary }]}>{n.name}</Text>
                </TouchableOpacity>); })}
            </View>
            <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 16 }]}>Phone number</Text>
            <TextInput value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="08012345678" placeholderTextColor={tokens.textSecondary}
              style={{ marginTop: 8, borderWidth: 1.5, borderColor: tokens.border, borderRadius: radius.md, padding: 14, color: tokens.textPrimary, fontSize: 18 }} />
          </View>

          <View style={card}>
            <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>Amount</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
              {AIRTIME_AMOUNTS.map(a => { const on = amount === a; return (
                <TouchableOpacity key={a} onPress={() => { setAmount(a); setCustom(""); }} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={{ width: "30%", paddingVertical: 14, alignItems: "center", borderRadius: radius.md, borderWidth: 1.5, borderColor: on ? tokens.primary : tokens.border, backgroundColor: on ? tokens.surface : "transparent" }}>
                  <Text style={[typography.label, { color: on ? tokens.primaryDark : tokens.textPrimary }]}>₦{a.toLocaleString()}</Text>
                </TouchableOpacity>); })}
            </View>
            <TextInput value={custom} onChangeText={t => { setCustom(t.replace(/\D/g, "")); setAmount(null); }} keyboardType="number-pad" placeholder="Other amount" placeholderTextColor={tokens.textSecondary}
              style={{ marginTop: 12, borderWidth: 1.5, borderColor: tokens.border, borderRadius: radius.md, padding: 14, color: tokens.textPrimary, fontSize: 18 }} />
          </View>

          <View style={card}>
            <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>When</Text>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
              <TouchableOpacity onPress={() => setPicker("date")} style={{ flex: 1, padding: 14, borderRadius: radius.md, borderWidth: 1.5, borderColor: tokens.border }} accessibilityLabel="Choose the date">
                <Text style={[typography.label, { color: tokens.textPrimary }]}>{when.toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short" })}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setPicker("time")} style={{ flex: 1, padding: 14, borderRadius: radius.md, borderWidth: 1.5, borderColor: tokens.border }} accessibilityLabel="Choose the time">
                <Text style={[typography.label, { color: tokens.textPrimary }]}>{when.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })}</Text>
              </TouchableOpacity>
            </View>
            {picker ? (
              <DateTimePicker value={when} mode={picker} minimumDate={new Date()} onChange={(_e, d) => { setPicker(Platform.OS === "ios" ? picker : null); if (d) setWhen(prev => { const n = new Date(prev); if (picker === "date") n.setFullYear(d.getFullYear(), d.getMonth(), d.getDate()); else n.setHours(d.getHours(), d.getMinutes(), 0, 0); return n; }); }} />
            ) : null}
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 12 }]}>You approve this once, now. It is bought at that time without asking again. To change anything, cancel it and schedule again.</Text>
          </View>

          <TouchableOpacity onPress={schedule} disabled={saving || value <= 0} accessibilityRole="button"
            style={{ backgroundColor: value > 0 ? tokens.primary : tokens.disabled, borderRadius: radius.lg, paddingVertical: 18, alignItems: "center", marginBottom: 24 }}>
            {saving ? <ActivityIndicator color={tokens.onPrimary} /> : <Text style={[typography.label, { color: tokens.onPrimary }]}>Schedule airtime</Text>}
          </TouchableOpacity>

          <Text style={[typography.sectionTitle, { color: tokens.primaryDark, marginBottom: 8 }]}>Your schedules</Text>
          {list === null ? <ActivityIndicator color={tokens.primary} /> : list.length === 0 ? <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>Nothing scheduled yet.</Text> : list.slice(0, 20).map(s => (
            <View key={s.id} style={{ ...card, marginBottom: 10, flexDirection: "row", alignItems: "center" }}>
              <View style={{ flex: 1 }}>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>₦{Number(s.amount).toLocaleString("en-NG")} · {s.network} · {s.phone}</Text>
                <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>{fmtWhen(s.scheduled_for)} · {STATUS_TEXT[s.status] ?? s.status}</Text>
                {s.status === "failed" && s.failure_reason ? <Text style={[typography.secondaryBody, { color: tokens.error, marginTop: 2 }]}>{s.failure_reason}</Text> : null}
              </View>
              {s.status === "pending" ? <TouchableOpacity onPress={() => cancel(s)} accessibilityRole="button" accessibilityLabel="Cancel this schedule"><Text style={[typography.label, { color: tokens.error }]}>Cancel</Text></TouchableOpacity> : null}
            </View>
          ))}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
