import { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, Switch, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import DateTimePicker from "@react-native-community/datetimepicker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { apiRequest, ApiError } from "../lib/apiClient";
import { getSession } from "../lib/session";
import { API_BASE_URL } from "../lib/apiConfig";

type PeriodOption = "30d" | "3m" | "6m" | "custom";
type FileFormat = "pdf" | "csv";
type GenerationView = "form" | "generating" | "ready" | "failed";

function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function computeRange(period: PeriodOption, customStart: Date, customEnd: Date): { start: Date; end: Date } {
  const end = period === "custom" ? customEnd : new Date();
  const start = new Date(end);
  if (period === "30d") start.setDate(start.getDate() - 30);
  else if (period === "3m") start.setMonth(start.getMonth() - 3);
  else if (period === "6m") start.setMonth(start.getMonth() - 6);
  else return { start: customStart, end: customEnd };
  return { start, end };
}

const PERIOD_OPTIONS: { key: PeriodOption; label: string }[] = [
  { key: "30d", label: "Last 30 Days" },
  { key: "3m", label: "Last 3 Months" },
  { key: "6m", label: "Last 6 Months" },
  { key: "custom", label: "Custom Range" },
];

export function DownloadStatementScreen({ navigation }: RootStackScreenProps<"DownloadStatement">) {
  const { tokens } = useTheme();

  const [period, setPeriod] = useState<PeriodOption>("30d");
  const today = new Date();
  const monthAgo = new Date();
  monthAgo.setDate(monthAgo.getDate() - 30);
  const [customStart, setCustomStart] = useState(monthAgo);
  const [customEnd, setCustomEnd] = useState(today);
  const [showStartPicker, setShowStartPicker] = useState(false);
  const [showEndPicker, setShowEndPicker] = useState(false);

  const [format, setFormat] = useState<FileFormat>("pdf");
  const [includeBalance, setIncludeBalance] = useState(false);
  const [includeAddress, setIncludeAddress] = useState(false);
  const [passwordProtect, setPasswordProtect] = useState(false);

  const [email, setEmail] = useState("");
  const [emailVerified, setEmailVerified] = useState(false);
  const [hasAddress, setHasAddress] = useState(false);

  const [view, setView] = useState<GenerationView>("form");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    apiRequest<{ user: { email: string | null }; emailVerified: boolean; hasAddress?: boolean }>("/auth/me")
      .then((res) => {
        setEmail(res.user.email ?? "");
        setEmailVerified(res.emailVerified);
        setHasAddress(!!res.hasAddress);
      })
      .catch(() => {});
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  const startPoll = (id: string) => {
    pollRef.current = setInterval(async () => {
      try {
        const status = await apiRequest<{ status: string; downloadUrl: string | null; errorMessage: string | null }>(
          `/wallet/statement/download-request/${id}`
        );
        if (status.status === "completed") {
          if (pollRef.current) clearInterval(pollRef.current);
          setDownloadUrl(status.downloadUrl);
          setView("ready");
        } else if (status.status === "failed" || status.status === "expired") {
          if (pollRef.current) clearInterval(pollRef.current);
          setErrorMessage(status.errorMessage ?? "Statement generation failed.");
          setView("failed");
        }
      } catch {
        // transient poll error — keep trying, the interval will retry
      }
    }, 2500);
  };

  const handleContinue = async () => {
    const { start, end } = computeRange(period, customStart, customEnd);
    if (start > end) {
      setErrorMessage("Start date must be before end date.");
      return;
    }
    setSubmitting(true);
    setErrorMessage("");
    try {
      const result = await apiRequest<{ requestId: string; status: string }>("/wallet/statement/download-request", {
        method: "POST",
        body: {
          startDate: toISODate(start),
          endDate: toISODate(end),
          category: "all",
          format,
          includeBalance,
          includeAddress,
          passwordProtect,
        },
      });
      setRequestId(result.requestId);
      setView("generating");
      startPoll(result.requestId);
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : "Couldn't start statement generation. Check your connection.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = () => {
    setView("form");
    setErrorMessage("");
  };

  const handleDownload = async () => {
    if (!downloadUrl) return;
    setDownloading(true);
    try {
      const session = await getSession();
      if (!session) throw new Error("Not signed in");
      const filename = `Chiuba-Statement.${format}`;
      const localUri = FileSystem.documentDirectory + filename;
      const result = await FileSystem.downloadAsync(`${API_BASE_URL}${downloadUrl}`, localUri, {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri);
      }
    } catch {
      setErrorMessage("Couldn't download the statement. Please try again.");
    } finally {
      setDownloading(false);
    }
  };

  const Header = (
    <View className="flex-row items-center px-5 pt-2 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
        <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
      </TouchableOpacity>
      <View className="flex-1 items-center mr-6">
        <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Download Statement</Text>
      </View>
    </View>
  );

  if (view === "generating") {
    return (
      <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
        {Header}
        <View className="flex-1 items-center justify-center px-8">
          <ActivityIndicator size="large" color={tokens.primary} />
          <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 24, textAlign: "center" }]}>
            Preparing your statement
          </Text>
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 8, textAlign: "center" }]}>
            This usually takes a few seconds. We'll let you know as soon as it's ready.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (view === "ready") {
    return (
      <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
        {Header}
        <View className="flex-1 items-center justify-center px-8">
          <View className="rounded-3xl items-center justify-center mb-6" style={{ width: 88, height: 88, backgroundColor: tokens.card }}>
            <Ionicons name="checkmark-circle" size={48} color={tokens.primary} />
          </View>
          <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 8, textAlign: "center" }]}>
            Statement ready
          </Text>
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 28, textAlign: "center" }]}>
            Your account statement has been generated successfully.
          </Text>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleDownload}
            disabled={downloading}
            style={{ borderRadius: 9999, paddingVertical: 16, paddingHorizontal: 32, backgroundColor: tokens.primary, opacity: downloading ? 0.7 : 1, flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            {downloading ? <ActivityIndicator color={tokens.onPrimary} /> : <Ionicons name="download-outline" size={20} color={tokens.onPrimary} />}
            <Text style={[typography.button, { color: tokens.onPrimary }]}>{downloading ? "Downloading…" : "Download Statement"}</Text>
          </TouchableOpacity>
          <TouchableOpacity activeOpacity={0.7} onPress={() => navigation.goBack()} style={{ marginTop: 16, paddingVertical: 10 }}>
            <Text style={[typography.button, { color: tokens.textSecondary }]}>Done</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (view === "failed") {
    return (
      <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
        {Header}
        <View className="flex-1 items-center justify-center px-8">
          <View className="rounded-3xl items-center justify-center mb-6" style={{ width: 88, height: 88, backgroundColor: `${tokens.error}1A` }}>
            <Ionicons name="close-circle" size={48} color={tokens.error} />
          </View>
          <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 8, textAlign: "center" }]}>
            Couldn't generate statement
          </Text>
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 28, textAlign: "center" }]}>
            {errorMessage || "Something went wrong. Please try again."}
          </Text>
          <TouchableOpacity activeOpacity={0.8} onPress={handleRetry} style={{ borderRadius: 9999, paddingVertical: 16, paddingHorizontal: 32, backgroundColor: tokens.primary }}>
            <Text style={[typography.button, { color: tokens.onPrimary }]}>Try Again</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      {Header}
      <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
        {/* Statement Period */}
        <View className="rounded-2xl p-5 mb-4" style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}>
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 14 }]}>Statement Period</Text>
          <View className="flex-row flex-wrap" style={{ gap: 10 }}>
            {PERIOD_OPTIONS.map((opt) => {
              const active = period === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  activeOpacity={0.8}
                  onPress={() => setPeriod(opt.key)}
                  style={{ paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9999, backgroundColor: active ? tokens.card : tokens.background, borderWidth: 1.5, borderColor: active ? tokens.primary : tokens.border }}
                >
                  <Text style={[typography.label, { color: active ? tokens.primaryDark : tokens.textPrimary }]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {period === "custom" ? (
            <View className="flex-row mt-4" style={{ gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 6 }]}>Start Date</Text>
                <TouchableOpacity activeOpacity={0.8} onPress={() => setShowStartPicker(true)} className="rounded-2xl p-3" style={{ backgroundColor: tokens.background, borderWidth: 1, borderColor: tokens.border }}>
                  <Text style={[typography.body, { color: tokens.textPrimary }]}>{customStart.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}</Text>
                </TouchableOpacity>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 6 }]}>End Date</Text>
                <TouchableOpacity activeOpacity={0.8} onPress={() => setShowEndPicker(true)} className="rounded-2xl p-3" style={{ backgroundColor: tokens.background, borderWidth: 1, borderColor: tokens.border }}>
                  <Text style={[typography.body, { color: tokens.textPrimary }]}>{customEnd.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {showStartPicker ? (
            <DateTimePicker
              value={customStart}
              mode="date"
              display={Platform.OS === "ios" ? "inline" : "default"}
              maximumDate={customEnd}
              onChange={(_, date) => { setShowStartPicker(Platform.OS === "ios"); if (date) setCustomStart(date); }}
            />
          ) : null}
          {showEndPicker ? (
            <DateTimePicker
              value={customEnd}
              mode="date"
              display={Platform.OS === "ios" ? "inline" : "default"}
              maximumDate={today}
              minimumDate={customStart}
              onChange={(_, date) => { setShowEndPicker(Platform.OS === "ios"); if (date) setCustomEnd(date); }}
            />
          ) : null}
        </View>

        {/* Email */}
        <View className="rounded-2xl p-5 mb-4" style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}>
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 6 }]}>Email</Text>
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 14 }]}>
            Your statement will be sent to your email once ready.
          </Text>
          <View className="flex-row items-center justify-between rounded-2xl p-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
            <Text style={[typography.body, { color: tokens.textPrimary }]} numberOfLines={1}>{email || "—"}</Text>
            {emailVerified ? (
              <View className="flex-row items-center" style={{ gap: 4 }}>
                <Ionicons name="checkmark-circle" size={16} color={tokens.primary} />
                <Text style={[typography.label, { color: tokens.primaryDark }]}>Verified</Text>
              </View>
            ) : (
              <TouchableOpacity onPress={() => navigation.navigate("ChangeEmail")} activeOpacity={0.7}>
                <Text style={[typography.label, { color: tokens.primary }]}>Edit</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* File Type */}
        <View className="rounded-2xl p-5 mb-4" style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}>
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 14 }]}>File Format</Text>
          <View className="flex-row" style={{ gap: 10 }}>
            {(["pdf", "csv"] as FileFormat[]).map((f) => {
              const active = format === f;
              return (
                <TouchableOpacity
                  key={f}
                  activeOpacity={0.8}
                  onPress={() => setFormat(f)}
                  style={{ flex: 1, alignItems: "center", paddingVertical: 14, borderRadius: 16, backgroundColor: active ? tokens.card : tokens.background, borderWidth: 1.5, borderColor: active ? tokens.primary : tokens.border }}
                >
                  <Text style={[typography.button, { color: active ? tokens.primaryDark : tokens.textPrimary }]}>{f.toUpperCase()}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Optional settings */}
        <View className="rounded-2xl p-5 mb-4" style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}>
          <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 6 }]}>Additional Options</Text>
          <View className="flex-row items-center justify-between py-3" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
            <Text style={[typography.body, { color: tokens.textPrimary, flex: 1 }]}>Include account balance</Text>
            <Switch value={includeBalance} onValueChange={setIncludeBalance} trackColor={{ true: tokens.primary, false: tokens.border }} />
          </View>
          <View className="flex-row items-center justify-between py-3" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border, opacity: hasAddress ? 1 : 0.5 }}>
            <Text style={[typography.body, { color: tokens.textPrimary, flex: 1 }]}>Include account address</Text>
            <Switch value={includeAddress} onValueChange={setIncludeAddress} disabled={!hasAddress} trackColor={{ true: tokens.primary, false: tokens.border }} />
          </View>
          <View className="flex-row items-center justify-between py-3">
            <View style={{ flex: 1 }}>
              <Text style={[typography.body, { color: tokens.textPrimary }]}>Password protect PDF</Text>
              <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 2 }]}>Coming soon</Text>
            </View>
            <Switch value={passwordProtect} onValueChange={setPasswordProtect} disabled trackColor={{ true: tokens.primary, false: tokens.border }} />
          </View>
        </View>

        {errorMessage ? (
          <Text style={[typography.secondaryBody, { color: tokens.error, textAlign: "center", marginBottom: 12 }]}>{errorMessage}</Text>
        ) : null}

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={handleContinue}
          disabled={submitting}
          style={{ borderRadius: 9999, paddingVertical: 16, alignItems: "center", backgroundColor: tokens.primary, opacity: submitting ? 0.7 : 1 }}
        >
          {submitting ? <ActivityIndicator color={tokens.onPrimary} /> : <Text style={[typography.button, { color: tokens.onPrimary }]}>Continue</Text>}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
