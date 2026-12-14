// Durable provider-call history (KYC-08): ProviderCallStore backed by public.kyc_provider_interactions (migration 20261203180000, installed on Chiuba-dev only).
// The table can hold only coded values: this mapper writes NOTHING else (no name, number, image, message, hash or free text). Anything that would not satisfy the table's own constraints (an invalid label, a provider reference
// shaped like an identity number) is dropped to NULL here, never stored. A score is NOT stored (its scale is a provider-defined unknown: D-K8), so score and the scale columns stay NULL.
// Errors are thrown to the caller (callProvider treats an unreadable or unwritable history as a definite failure BEFORE any provider call). A unique violation is reported as "duplicate", exactly what the table refuses.
// Selection: durable only when KYC_PROVIDER_HISTORY=durable (opt-in per environment AFTER the migration is installed there); otherwise the in-memory store is used and cross-process protection is NOT in place.
import { randomUUID } from "node:crypto";
import { makeResult, type KycOperation, type KycOperationResult } from "./contract";
import { defaultProviderCallStore, type AttemptRecord, type ProviderCallStore } from "./providerCall";

const REF = /^[A-Za-z0-9._:-]{1,128}$/;
const PROVIDER = /^[a-z0-9_]{2,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const safeRef = (v: string | null): string | null => (v && REF.test(v) && !/^[0-9]{10,12}$/.test(v) ? v : null);
const safeProvider = (v: string): string => { const x = v.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40); return PROVIDER.test(x) ? x : "unknown"; };

/** The exact row this store would write for a record. Pure, so it can be tested and checked against the table's constraints. */
export function toRow(a: AttemptRecord): Record<string, unknown> {
  if (a.result.outcome === "rejected_input") throw new Error("rejected_input is Chiuba-side validation and is never stored as a provider interaction");
  if (a.operation === "identity_lookup" && a.idType !== "bvn" && a.idType !== "nin") throw new Error("an identity lookup record needs the identifier kind");
  return {
    contract_version: "kyc.v1", operation: a.operation, id_type: a.operation === "identity_lookup" ? a.idType : null, subject_user_id: a.subjectUserId, provider: safeProvider(a.provider), mode: a.mode,
    correlation_id: UUID.test(a.correlationId) ? a.correlationId : randomUUID(), idempotency_key: a.idempotencyKey, attempt_number: a.attemptNumber, phase: a.phase,
    requested_at: a.requestedAt, responded_at: a.respondedAt, latency_ms: a.latencyMs, timed_out: a.timedOut,
    kyc_outcome: a.result.outcome, failure_class: a.result.failureClass, decision: a.result.decision, provider_reference: safeRef(a.result.providerReference),
  };
}

type Row = { operation: KycOperation; idempotency_key: string; attempt_number: number; phase: "started" | "finished"; subject_user_id: string; correlation_id: string; provider: string; mode: "mock" | "live"; id_type: "bvn" | "nin" | null;
  requested_at: string; responded_at: string | null; latency_ms: number | null; timed_out: boolean; kyc_outcome: KycOperationResult["outcome"]; failure_class: KycOperationResult["failureClass"]; decision: KycOperationResult["decision"]; provider_reference: string | null };
export function fromRow(r: Row): AttemptRecord {
  const result = makeResult({ operation: r.operation, mode: r.mode, outcome: r.kyc_outcome, failureClass: r.failure_class, decision: r.decision, providerReference: r.provider_reference });
  return { operation: r.operation, idempotencyKey: r.idempotency_key, attemptNumber: r.attempt_number, phase: r.phase, subjectUserId: r.subject_user_id, correlationId: r.correlation_id, provider: r.provider, mode: r.mode, requestedAt: r.requested_at, respondedAt: r.responded_at, latencyMs: r.latency_ms, timedOut: r.timed_out, result, idType: r.id_type };
}

type Client = { from: (t: string) => any };
export class SupabaseProviderCallStore implements ProviderCallStore {
  readonly durable = true;
  constructor(private client?: Client) {}
  /** Read-only: a head query proves the table exists, the database is reachable and SELECT is permitted. INSERT permission cannot be proven without a write; it is enforced by the write-ahead record before every provider call (a refusal there also means zero provider calls). */
  async checkReady(): Promise<void> {
    const { error } = await (await this.db()).from("kyc_provider_interactions").select("operation", { head: true, count: "exact" }).limit(1);
    if (error) throw new Error("history_check_failed:" + ((error as { code?: string }).code ?? "unknown"));
  }
  private async db(): Promise<Client> { if (this.client) return this.client; const { supabase } = await import("../supabase"); return supabase as unknown as Client; }
  async recordAttempt(a: AttemptRecord): Promise<"recorded" | "duplicate"> {
    const row = toRow(a); const { error } = await (await this.db()).from("kyc_provider_interactions").insert(row);
    if (!error) return "recorded"; if ((error as { code?: string }).code === "23505") return "duplicate";
    throw new Error("provider-call history write failed: " + ((error as { code?: string }).code ?? "unknown"));
  }
  async attemptsFor(operation: KycOperation, key: string): Promise<AttemptRecord[]> {
    const { data, error } = await (await this.db()).from("kyc_provider_interactions").select("*").eq("operation", operation).eq("idempotency_key", key).order("attempt_number", { ascending: true }).order("created_at", { ascending: true });
    if (error) throw new Error("provider-call history read failed: " + ((error as { code?: string }).code ?? "unknown")); return ((data ?? []) as Row[]).map(fromRow);
  }
  async latestForSubject(subjectUserId: string, operation: KycOperation): Promise<AttemptRecord | null> {
    const { data, error } = await (await this.db()).from("kyc_provider_interactions").select("*").eq("subject_user_id", subjectUserId).eq("operation", operation).order("requested_at", { ascending: false }).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error("provider-call history read failed: " + ((error as { code?: string }).code ?? "unknown")); return data ? fromRow(data as Row) : null;
  }
}

const durable = new SupabaseProviderCallStore();
/** The store callProvider uses when none is passed: durable only on explicit opt-in (KYC_PROVIDER_HISTORY=durable), else in memory. */
export function resolveProviderCallStore(env: Record<string, string | undefined> = process.env): ProviderCallStore {
  return (env.KYC_PROVIDER_HISTORY ?? "").trim().toLowerCase() === "durable" ? durable : defaultProviderCallStore;
}
