import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, View, Text, TouchableOpacity, ActivityIndicator, Vibration } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, ApiError } from "../lib/apiClient";
import { getLocalPinLength } from "../lib/session";
import { weakPinMessage } from "../lib/pinPolicy";
import { getBiometricSigner, biometricApprovalSupported } from "../lib/biometricSigner";
import { getBiometricStatus, biometricLabel } from "../lib/biometric";
import { registerTransactionAuthHost, AuthorisationCancelled, TRANSACTION_AUTH_HEADER, type HostRequest, type PaymentContext } from "../lib/transactionAuth";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";

// One place that handles every Transaction PIN and payment-approval prompt, so no payment screen ever touches a PIN:
//   authorise        : (first payment only) explain + create the Transaction PIN, offer biometric approval; then Face ID / fingerprint if set up, else the 4-digit Transaction PIN.
//   change / reset   : Transaction PIN change and forgotten-PIN reset (a reset on a freshly set-up phone becomes a review by the Chiuba team).
//   enable / disable : biometric approval preference.
// The phone's passcode is never accepted in place of the Transaction PIN. Nothing is sent to the server until the customer finishes a prompt, and a payment request is only made AFTER this resolves,
// so setting up the PIN in the middle of a payment can never send the payment twice.
type Prompt = { id: "login" | "current" | "new" | "confirm" | "pin"; title: string; hint?: string; length: number };
type View_ = { kind: "closed" } | { kind: "intro" } | { kind: "pad"; prompt: Prompt } | { kind: "biometric_offer" } | { kind: "working"; text: string } | { kind: "message"; title: string; body: string };

const KEYS = [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], ["", "0", "del"]];

export function TransactionAuthHost() {
  const { tokens } = useTheme();
  const [view, setView] = useState<View_>({ kind: "closed" });
  const [digits, setDigits] = useState("");
  const [error, setError] = useState("");
  const [payment, setPayment] = useState<PaymentContext | null>(null);
  const waiter = useRef<((value: string | null) => void) | null>(null);                 // resolves with the finished prompt's digits, or null if the customer backed out
  const busy = useRef(false);
  const bioLabel = useRef("Face ID or fingerprint");

  // ── tiny prompt engine ──
  const ask = useCallback((prompt: Prompt): Promise<string | null> => new Promise(resolve => { setDigits(""); setView({ kind: "pad", prompt }); waiter.current = resolve; }), []);
  const close = useCallback(() => { setView({ kind: "closed" }); setDigits(""); setError(""); setPayment(null); busy.current = false; waiter.current = null; }, []);
  const cancelPrompt = () => { const w = waiter.current; waiter.current = null; if (w) w(null); else close(); };
  const failMessage = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

  const press = (k: string) => {
    if (view.kind !== "pad") return;
    setError("");
    if (k === "del") { setDigits(d => d.slice(0, -1)); return; }
    if (digits.length >= view.prompt.length) return;
    const next = digits + k; setDigits(next);
    if (next.length === view.prompt.length) { const w = waiter.current; waiter.current = null; setTimeout(() => w?.(next), 80); }
  };

  /** Ask for a PIN repeatedly until the server accepts it or the customer backs out. `attempt` returns null on success or an error message to show. */
  async function askUntilOk(prompt: Prompt, attempt: (value: string) => Promise<string | null>): Promise<string | null> {
    for (;;) {
      const v = await ask(prompt); if (v === null) return null;
      setView({ kind: "working", text: "Checking…" });
      const problem = await attempt(v);
      if (problem === null) return v;
      Vibration.vibrate(150); setError(problem);
    }
  }

  async function loginLength(): Promise<number> { return getLocalPinLength(); }

  /** new + confirm, rejecting weak PINs and mismatches locally for quick feedback (the server checks again). */
  async function askNewPin(): Promise<string | null> {
    for (;;) {
      const first = await ask({ id: "new", title: "Choose your Transaction PIN", hint: "4 digits. Must be different from your Login PIN.", length: 4 }); if (first === null) return null;
      const weak = weakPinMessage(first); if (weak) { setError(weak); continue; }
      const second = await ask({ id: "confirm", title: "Enter it again", length: 4 }); if (second === null) return null;
      if (second !== first) { setError("The two PINs don't match. Let's try again."); continue; }
      return first;
    }
  }

  async function offerBiometric(pin: string): Promise<void> {
    if (!(await biometricApprovalSupported())) return;
    const st = await getBiometricStatus().catch(() => null); if (st) bioLabel.current = biometricLabel(st.kind);
    const accepted = await new Promise<boolean>(resolve => { setView({ kind: "biometric_offer" }); waiter.current = v => resolve(v === "yes"); });
    if (accepted) await registerBiometric(pin);
  }

  async function registerBiometric(pin: string): Promise<boolean> {
    const signer = getBiometricSigner(); if (!signer) return false;
    try {
      setView({ kind: "working", text: "Setting up…" });
      const { challenge } = await apiRequest<{ challenge: string }>("/auth/tx-pin/biometric/challenge", { method: "POST", body: {} });
      const key = await signer.createKey();
      const signature = await signer.sign(`chiuba-tx-enrol-v1.${challenge}`, "Set up approval with your phone's security");
      if (!signature) { await signer.deleteKey().catch(() => undefined); return false; }
      await apiRequest("/auth/tx-pin/biometric/enable", { method: "POST", body: { publicKey: key.publicKey, platform: key.platform, challenge, signature, pin } });
      return true;
    } catch { await signer.deleteKey().catch(() => undefined); return false; }
  }

  /**
   * First payment (one-time setup, final founder decision): explain that a separate Transaction PIN is needed, ask for a new 4-digit PIN twice, create it. The customer is NOT asked for the Login PIN
   * here: the signed-in, device-bound session already proves who they are, and the server keeps the new PIN different from the Login PIN by itself. Returns the new PIN, or null if the customer
   * backed out. The pending payment is not sent until this and the normal approval are both complete, so it can be processed at most once.
   */
  async function createFlow(): Promise<string | null> {
    const go = await new Promise<boolean>(resolve => { setView({ kind: "intro" }); waiter.current = v => resolve(v === "yes"); });
    if (!go) return null;
    for (;;) {
      const next = await askNewPin(); if (next === null) return null;
      setView({ kind: "working", text: "Setting up…" });
      const state = { outcome: "restart" as "created" | "restart" | "stop", message: "" };
      try { await apiRequest("/auth/tx-pin/create", { method: "POST", body: { pin: next } }); state.outcome = "created"; }
      catch (e) {
        if (e instanceof ApiError && (e.code === "TX_PIN_WEAK" || e.code === "TX_PIN_SAME_AS_LOGIN")) state.message = e.message;               // choose a different Transaction PIN
        else if (e instanceof ApiError && e.code === "TX_PIN_ALREADY_SET") state.outcome = "created";
        else if (e instanceof ApiError && e.code === "PIN_VERIFICATION_REQUIRED") { state.outcome = "stop"; }                            // the app's normal Login PIN check opens (apiClient); nothing was sent
        else { Vibration.vibrate(150); state.message = failMessage(e, "We couldn't do that. Check your connection and try again."); }
      }
      if (state.outcome === "created") return next;
      if (state.outcome === "stop") return null;
      setError(state.message || "Please choose a different Transaction PIN.");
    }
  }

  async function runAuthorise(req: Extract<HostRequest, { kind: "authorise" }>) {
    busy.current = true; setPayment(req.payment); setView({ kind: "working", text: "One moment…" });
    try {
      let status = await apiRequest<{ enrolled: boolean }>("/auth/tx-pin/status");
      if (!status.enrolled) {
        const pin = await createFlow(); if (pin === null) { req.reject(new AuthorisationCancelled()); close(); return; }
        await offerBiometric(pin);
        status = { enrolled: true };
      }
      for (let round = 0; round < 3; round++) {
        setView({ kind: "working", text: "One moment…" });
        const b = await apiRequest<{ authId: string; signingMessage: string; biometricAvailable: boolean }>("/auth/tx-auth/begin", { method: "POST", body: { purpose: req.payment.purpose, details: req.payment.body, idempotencyKey: req.payment.body.idempotencyKey } });
        const done = (authId: string) => { req.resolve({ authId, headers: { [TRANSACTION_AUTH_HEADER]: authId } }); close(); };
        const signer = getBiometricSigner();
        if (b.biometricAvailable && signer) {                                                // Face ID / fingerprint first; any failure falls back to the Transaction PIN
          const sig = await signer.sign(b.signingMessage, `Confirm ${req.payment.amountLabel}`).catch(() => null);
          if (sig) {
            try { await apiRequest("/auth/tx-auth/confirm", { method: "POST", body: { authId: b.authId, signature: sig } }); done(b.authId); return; }
            catch { /* fall through to the PIN */ }
          }
        }
        let expired = false;
        const pin = await askUntilOk({ id: "pin", title: "Enter your Transaction PIN", length: 4 }, async (value) => {
          try { await apiRequest("/auth/tx-auth/confirm", { method: "POST", body: { authId: b.authId, pin: value } }); return null; }
          catch (e) {
            if (e instanceof ApiError && e.code === "TRANSACTION_AUTH_NOT_PENDING") { expired = true; return null; }          // took longer than 2 minutes: start a fresh authorisation
            if (e instanceof ApiError && e.code === "TX_PIN_LOCKED") { return e.message; }
            return failMessage(e, "We couldn't check that. Check your connection and try again.");
          }
        });
        if (pin === null) { req.reject(new AuthorisationCancelled()); close(); return; }
        if (!expired) { done(b.authId); return; }
      }
      req.reject(new Error("That took too long. Please try again.")); close();
    } catch (e) { req.reject(e instanceof Error ? e : new Error("We couldn't confirm the payment.")); close(); }
  }

  async function runChangeOrReset(kind: "change_pin" | "reset_pin", done: () => void) {
    busy.current = true; setView({ kind: "working", text: "One moment…" });
    try {
      const len = await loginLength();
      const current = kind === "change_pin" ? await ask({ id: "current", title: "Enter your current Transaction PIN", length: 4 }) : "";
      if (current === null) { close(); done(); return; }
      const next = await askNewPin(); if (next === null) { close(); done(); return; }
      let finished = false;
      const login = await askUntilOk({ id: "login", title: "Enter your Login PIN", length: len }, async (loginPin) => {
        try {
          const r = await apiRequest<{ code?: string; message?: string }>(kind === "change_pin" ? "/auth/tx-pin/change" : "/auth/tx-pin/reset", { method: "POST", body: kind === "change_pin" ? { currentPin: current, newPin: next, loginPin } : { newPin: next, loginPin } });
          if (r?.code === "RECOVERY_PENDING") { setView({ kind: "message", title: "We're checking it's you", body: r.message ?? "Resetting your Transaction PIN on a new phone needs a quick review by the Chiuba team. Your money is safe." }); finished = true; return null; }
          setView({ kind: "message", title: "Transaction PIN updated", body: "Your new Transaction PIN is ready to use." }); finished = true; return null;
        } catch (e) { return failMessage(e, "We couldn't do that. Check your connection and try again."); }
      });
      if (login === null || !finished) { close(); done(); return; }
      await new Promise<void>(resolve => { waiter.current = () => resolve(); });
      close(); done();
    } catch { close(); done(); }
  }

  async function runEnable(done: (ok: boolean) => void) {
    busy.current = true;
    if (!(await biometricApprovalSupported())) { setView({ kind: "message", title: "Not available on this phone yet", body: "Your phone can't approve payments with Face ID or fingerprint in this version of Chiuba. You can keep using your Transaction PIN." }); await new Promise<void>(r => { waiter.current = () => r(); }); close(); done(false); return; }
    let ok = false;
    const pin = await askUntilOk({ id: "pin", title: "Enter your Transaction PIN", length: 4 }, async (value) => { ok = await registerBiometric(value); return ok ? null : "We couldn't set that up. Please try again."; });
    close(); done(pin !== null && ok);
  }

  useEffect(() => registerTransactionAuthHost((r: HostRequest) => {
    if (busy.current) { if (r.kind === "authorise") r.reject(new Error("Please finish the current confirmation first.")); return; }
    if (r.kind === "authorise") void runAuthorise(r);
    else if (r.kind === "change_pin" || r.kind === "reset_pin") void runChangeOrReset(r.kind, r.done);
    else if (r.kind === "enable_biometric") void runEnable(r.done);
    else { void (async () => { try { await apiRequest("/auth/tx-pin/biometric/disable", { method: "POST", body: {} }); await getBiometricSigner()?.deleteKey().catch(() => undefined); } catch { /* the server key is revoked on the next successful attempt */ } r.done(); })(); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  if (view.kind === "closed") return null;
  const prompt = view.kind === "pad" ? view.prompt : null;
  return (
    <Modal visible animationType="slide" onRequestClose={cancelPrompt} transparent={false}>
      <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
        <View style={{ flexDirection: "row", paddingHorizontal: 20, paddingTop: 8 }}>
          <TouchableOpacity onPress={() => (view.kind === "working" ? undefined : cancelPrompt())} accessibilityLabel="Close" hitSlop={10} style={{ height: 40, width: 40, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        {payment && view.kind !== "message" ? (
          <View style={{ marginHorizontal: 20, marginTop: 8, borderRadius: 20, padding: 16, backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border, alignItems: "center" }}>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>{payment.title}</Text>
            <Text style={[typography.display, { fontSize: 28, lineHeight: 34, color: tokens.textPrimary }]}>{payment.amountLabel}</Text>
            {payment.subtitle ? <Text style={[typography.body, { color: tokens.textSecondary }]}>{payment.subtitle}</Text> : null}
          </View>
        ) : null}

        {view.kind === "working" ? (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={tokens.primary} /><Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>{view.text}</Text></View>
        ) : view.kind === "intro" ? (
          <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 24 }}>
            <View style={{ height: 56, width: 56, borderRadius: 18, backgroundColor: tokens.primary, alignItems: "center", justifyContent: "center" }}><Ionicons name="shield-checkmark" size={28} color={tokens.onPrimary} /></View>
            <Text style={[typography.display, { color: tokens.textPrimary, marginTop: 16 }]}>Set your Transaction PIN</Text>
            <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 10 }]}>Before your first payment, choose a 4-digit Transaction PIN. It is different from your Login PIN and keeps your money safe: nobody can send your money without it.</Text>
            <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 10 }]}>It only takes a moment, and your payment will be waiting for you.</Text>
            <View style={{ flex: 1 }} />
            <TouchableOpacity onPress={() => waiter.current?.("yes")} accessibilityRole="button" style={{ borderRadius: 999, paddingVertical: 18, alignItems: "center", backgroundColor: tokens.primary, marginBottom: 12 }}><Text style={[typography.button, { color: tokens.onPrimary }]}>Continue</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => waiter.current?.("no")} accessibilityRole="button" style={{ paddingVertical: 14, alignItems: "center" }}><Text style={[typography.label, { color: tokens.textSecondary }]}>Not now</Text></TouchableOpacity>
          </View>
        ) : view.kind === "biometric_offer" ? (
          <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 24 }}>
            <View style={{ height: 56, width: 56, borderRadius: 18, backgroundColor: tokens.primary, alignItems: "center", justifyContent: "center" }}><Ionicons name="finger-print" size={28} color={tokens.onPrimary} /></View>
            <Text style={[typography.display, { color: tokens.textPrimary, marginTop: 16 }]}>Approve payments faster</Text>
            <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 10 }]}>Would you like to use {bioLabel.current} to approve your transactions? If it doesn't work, you can always use your Transaction PIN.</Text>
            <View style={{ flex: 1 }} />
            <TouchableOpacity onPress={() => waiter.current?.("yes")} accessibilityRole="button" style={{ borderRadius: 999, paddingVertical: 18, alignItems: "center", backgroundColor: tokens.primary, marginBottom: 12 }}><Text style={[typography.button, { color: tokens.onPrimary }]}>Yes, use it</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => waiter.current?.("no")} accessibilityRole="button" style={{ paddingVertical: 14, alignItems: "center" }}><Text style={[typography.label, { color: tokens.textSecondary }]}>Not now</Text></TouchableOpacity>
          </View>
        ) : view.kind === "message" ? (
          <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 40 }}>
            <Text style={[typography.display, { color: tokens.textPrimary }]}>{view.title}</Text>
            <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 10 }]}>{view.body}</Text>
            <View style={{ flex: 1 }} />
            <TouchableOpacity onPress={() => waiter.current?.("ok")} accessibilityRole="button" style={{ borderRadius: 999, paddingVertical: 18, alignItems: "center", backgroundColor: tokens.primary }}><Text style={[typography.button, { color: tokens.onPrimary }]}>OK</Text></TouchableOpacity>
          </View>
        ) : prompt ? (
          <View style={{ flex: 1, justifyContent: "space-between" }}>
            <View style={{ alignItems: "center", paddingTop: 24, paddingHorizontal: 24 }}>
              <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary, textAlign: "center" }]}>{prompt.title}</Text>
              {prompt.hint ? <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 6, textAlign: "center" }]}>{prompt.hint}</Text> : null}
              <View style={{ flexDirection: "row", marginTop: 22, marginBottom: 14 }}>
                {Array.from({ length: prompt.length }).map((_, i) => (
                  <View key={i} style={{ marginHorizontal: 10, height: 16, width: 16, borderRadius: 8, borderWidth: 2, borderColor: i < digits.length ? tokens.primary : tokens.disabled, backgroundColor: i < digits.length ? tokens.primary : "transparent" }} />
                ))}
              </View>
              {error ? <Text accessibilityLiveRegion="polite" style={[typography.label, { color: tokens.error, textAlign: "center" }]}>{error}</Text> : <View style={{ height: 18 }} />}
            </View>
            <View style={{ paddingHorizontal: 40, paddingBottom: 28 }}>
              {KEYS.map((row, ri) => (
                <View key={ri} style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 14 }}>
                  {row.map((k, ki) => k === "" ? <View key={ki} style={{ height: 62, width: 80 }} /> : (
                    <TouchableOpacity key={ki} onPress={() => press(k)} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={k === "del" ? "Delete" : k}
                      style={{ height: 62, width: 80, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: k === "del" ? "transparent" : tokens.surface }}>
                      {k === "del" ? <Ionicons name="backspace-outline" size={26} color={tokens.textPrimary} /> : <Text style={[typography.screenTitle, { fontSize: 24, color: tokens.textPrimary }]}>{k}</Text>}
                    </TouchableOpacity>
                  ))}
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}
