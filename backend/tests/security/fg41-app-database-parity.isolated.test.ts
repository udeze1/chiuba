import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// FG-41 PARITY: the application's new-device cap decision (the REAL getRestrictedOutflowSince plus the cap arithmetic enforceRules uses) and the PROPOSED, UNAPPLIED database trigger (run on an in-memory PostgreSQL ENGINE) must give the SAME
// accept/refuse answer for the same history and the same request. Evidence class: LOCAL IN-MEMORY ENGINE + simulated application read. NOT a real database, NOT the real schema, NOT the real transaction enum; the migration's fingerprint placeholders are replaced
// here by values computed on this in-memory baseline only (never the real project's values).
const h = vi.hoisted(() => ({ rows: [] as { initiated_by: string; transaction_type: string; status: string; total_amount: number; created_at: string; updated_at?: string }[] }));
vi.mock("../../src/lib/supabase", () => {
  const from = () => {
    const f: ((r: any) => boolean)[] = [];
    const q: any = new Proxy({}, { get: (_t, m: string) => {
      if (m === "then") return (res: (v: unknown) => unknown) => Promise.resolve({ data: h.rows.filter(r => f.every(x => x(r))), error: null }).then(res);
      if (m === "eq") return (c: string, v: unknown) => { f.push(r => r[c] === v); return q; };
      if (m === "in") return (c: string, v: unknown[]) => { f.push(r => v.includes(r[c])); return q; };
      if (m === "gte") return (c: string, v: string) => { f.push(r => r[c] >= v); return q; };
      return () => q;
    } });
    return q;
  };
  return { supabase: { from } };
});
import { getRestrictedOutflowSince, NEW_DEVICE_OUTFLOW_CAP, NEW_DEVICE_WINDOW_HOURS, NEW_DEVICE_CAPPED_TRANSACTION_TYPES } from "../../src/lib/deviceBinding";

const root = path.resolve(__dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const OLD = read("supabase/migrations/20261108120000_new_device_cap_internal_transfers.sql");
const UP_RAW = read("supabase/proposed/20261210100000_new_device_cap_trailing_window.sql");
const U = "11111111-1111-4111-8111-111111111111";
const FN_FP = `SELECT md5(regexp_replace(pg_get_functiondef(p.oid), '\\mextensions\\.', '', 'g')) AS h FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='enforce_new_device_outflow_cap'`;
const TRG_FP = `SELECT md5(regexp_replace(pg_get_triggerdef(t.oid), '\\mextensions\\.', '', 'g') || '|' || t.tgenabled::text) AS h FROM pg_trigger t WHERE t.tgrelid='public.transactions'::regclass AND NOT t.tgisinternal AND t.tgname='transactions_new_device_outflow_cap'`;

const soon = <T,>(m: T): T => JSON.parse(JSON.stringify(m ?? {}).replace(/@ago:(\d+)/g, (_x, h) => new Date(Date.now() - Number(h) * 3_600_000).toISOString()).split("@soon").join(new Date(Date.now() + 60_000).toISOString()));   // "@ago:N" = N hours ago   // "@soon": one minute from now: after the payment was created, inside the 5-minute future tolerance
type Hist = { type: string; status: string; amount: number; hoursAgo: number; metadata?: Record<string, unknown> };
async function database(history: Hist[]): Promise<PGlite> {
  const d = new PGlite();
  await d.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE TABLE public.transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), initiated_by uuid, transaction_type text NOT NULL, status text NOT NULL, total_amount numeric NOT NULL, idempotency_key text, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb DEFAULT '{}'::jsonb, updated_at timestamptz DEFAULT now());
    CREATE TABLE public.devices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, is_bound boolean NOT NULL DEFAULT true, activation_kind text, activated_at timestamptz NOT NULL DEFAULT now());`);
  await d.exec(OLD); await d.exec("REVOKE ALL ON FUNCTION public.enforce_new_device_outflow_cap() FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.enforce_new_device_outflow_cap() TO service_role;");
  const fp = (await d.query<{ h: string }>(FN_FP)).rows[0].h, tp = (await d.query<{ h: string }>(TRG_FP)).rows[0].h;
  // a replacement device activated 30 minutes ago: the restriction is active; history is inserted BEFORE the new trigger is replaced so only the new rule is under test
  await d.exec(`INSERT INTO public.devices (user_id, is_bound, activation_kind, activated_at) VALUES ('${U}', true, 'replacement', now() - interval '30 minutes')`);
  for (const t of history) await d.exec(`ALTER TABLE public.transactions DISABLE TRIGGER USER; INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount, metadata, created_at) VALUES ('${U}', '${t.type}', '${t.status}', ${t.amount}, '${JSON.stringify(soon(t.metadata ?? {}))}'::jsonb, now() - interval '${t.hoursAgo * 60} minutes'); ALTER TABLE public.transactions ENABLE TRIGGER USER;`);
  await d.exec(UP_RAW.replace("@@FG41_FUNCTION_FINGERPRINT@@", fp).replace("@@FG41_TRIGGER_FINGERPRINT@@", tp));
  return d;
}
const appRefuses = async (history: Hist[], type: string, amount: number) => {
  h.rows = history.map(t => ({ initiated_by: "u1", transaction_type: t.type, status: t.status, total_amount: t.amount, metadata: soon(t.metadata ?? {}), updated_at: new Date().toISOString(), created_at: new Date(Date.now() - t.hoursAgo * 3_600_000).toISOString() }));
  const used = await getRestrictedOutflowSince("u1", new Date(Date.now() - NEW_DEVICE_WINDOW_HOURS * 3_600_000).toISOString());
  return (NEW_DEVICE_CAPPED_TRANSACTION_TYPES as readonly string[]).includes(type) && used + amount > NEW_DEVICE_OUTFLOW_CAP;     // the arithmetic enforceRules applies
};
const dbRefuses = async (d: PGlite, type: string, amount: number) => { try { await d.exec(`INSERT INTO public.transactions (initiated_by, transaction_type, status, total_amount) VALUES ('${U}', '${type}', 'pending', ${amount})`); return false; } catch (e) { if (/NEW_DEVICE_CAP_EXCEEDED/.test((e as Error).message)) return true; throw e; } };

const FLAG = { successAfterReversal: { source: "webhook", detectedAt: "@soon", transactionStatus: "reversed", providerReference: "P1" } };
beforeEach(() => { h.rows = []; });

describe("the application and the proposed database trigger agree", () => {
  const histories: [string, Hist[]][] = [
    ["empty history", []],
    ["15,000 spent 2 hours ago (before the second replacement 30 minutes ago): the case FG-41 closes", [{ type: "withdrawal", status: "success", amount: 15_000, hoursAgo: 2 }]],
    ["mixed covered types inside the window", [{ type: "transfer", status: "success", amount: 7_000, hoursAgo: 5 }, { type: "airtime", status: "pending", amount: 3_000, hoursAgo: 20 }, { type: "bill", status: "success", amount: 2_000, hoursAgo: 23 }]],
    ["spending just outside the window does not count", [{ type: "withdrawal", status: "success", amount: 19_000, hoursAgo: 25 }]],
    ["failed, reversed and uncovered types do not count", [{ type: "withdrawal", status: "failed", amount: 9_000, hoursAgo: 1 }, { type: "withdrawal", status: "reversed", amount: 9_000, hoursAgo: 1 }, { type: "contribution", status: "success", amount: 90_000, hoursAgo: 1 }, { type: "deposit", status: "success", amount: 90_000, hoursAgo: 1 }, { type: "payout", status: "success", amount: 90_000, hoursAgo: 1 }]],
    ["exactly at the cap", [{ type: "withdrawal", status: "success", amount: 20_000, hoursAgo: 3 }]],
    ["a provider-confirmed outflow of a payment that stayed reversed counts; an ordinary reversal and a returned one do not (founder decision, 11 December 2026)", [{ type: "withdrawal", status: "reversed", amount: 12_000, hoursAgo: 3, metadata: FLAG }, { type: "withdrawal", status: "reversed", amount: 9_000, hoursAgo: 3, metadata: {} }, { type: "airtime", status: "reversed", amount: 9_000, hoursAgo: 3, metadata: { successAfterReversal: { ...FLAG.successAfterReversal }, outflowReturned: { at: "2026-12-11T00:00:00Z" } } }, { type: "bill", status: "pending", amount: 3_000, hoursAgo: 2, metadata: { successAfterReversal: { note: "held, no transactionStatus" } } }]],
    ["the date the money LEFT decides, not the creation date: created 40 hours ago and confirmed now counts; confirmed 30 hours ago does not; a valid confirmedAt wins over detectedAt", [{ type: "withdrawal", status: "reversed", amount: 12_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 9_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", detectedAt: "@ago:30" } } }, { type: "airtime", status: "reversed", amount: 7_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "@ago:30", detectedAt: "@soon" } } }, { type: "bill", status: "reversed", amount: 3_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "@ago:2", detectedAt: "@ago:30" } } }]],
    ["invalid, future and pre-creation confirmedAt fall back to detectedAt; with no valid time the flag does not count", [{ type: "withdrawal", status: "reversed", amount: 5_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "garbage", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 6_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "2999-01-01T00:00:00Z", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 7_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "@ago:45", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 8_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "garbage", detectedAt: "garbage" } } }, { type: "withdrawal", status: "reversed", amount: 9_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed" } } }]],
    ["ISOLATED pre-creation rule: ONE flagged payment created 40 hours ago whose confirmedAt is 45 hours ago (before it existed) must fall back to detectedAt (now) and count", [{ type: "withdrawal", status: "reversed", amount: 15_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "@ago:45", detectedAt: "@soon" } } }]],
    ["ISOLATED future rule: ONE flagged payment whose confirmedAt is far in the future and whose detectedAt is 30 hours ago must fall back to detectedAt (outside the window) and NOT count", [{ type: "withdrawal", status: "reversed", amount: 15_000, hoursAgo: 40, metadata: { successAfterReversal: { source: "webhook", transactionStatus: "reversed", confirmedAt: "2999-01-01T00:00:00Z", detectedAt: "@ago:30" } } }]],
    ["the older held-payment flag: poller and webhook sources count once the payment is reversed; ops, unknown and missing sources never count", [{ type: "withdrawal", status: "reversed", amount: 4_000, hoursAgo: 3, metadata: { successAfterReversal: { source: "poller", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 8_000, hoursAgo: 3, metadata: { successAfterReversal: { source: "ops", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 8_000, hoursAgo: 3, metadata: { successAfterReversal: { source: "customer", detectedAt: "@soon" } } }, { type: "withdrawal", status: "reversed", amount: 8_000, hoursAgo: 3, metadata: { successAfterReversal: { detectedAt: "@soon" } } }]],
    ["a flagged reversed outflow of an uncovered type (deposit) or outside the window does not count", [{ type: "deposit", status: "reversed", amount: 19_000, hoursAgo: 3, metadata: FLAG }, { type: "withdrawal", status: "reversed", amount: 19_000, hoursAgo: 25, metadata: FLAG }]],
    ["a payment in flight (processing) counts, in the application and in the database", [{ type: "transfer", status: "processing", amount: 12_000, hoursAgo: 2 }, { type: "bill", status: "pending", amount: 6_000, hoursAgo: 4 }]],
  ];
  const amounts = [1, 4_999, 5_000, 5_001, 10_000, 19_999, 20_000, 20_001];
  const types = ["withdrawal", "transfer", "airtime", "data", "bill", "contribution", "deposit"];
  for (const [name, history] of histories) {
    it(`${name}: same decision for every covered type and amount (and uncovered types are never refused by either)`, async () => {
      const d = await database(history); let checked = 0;
      for (const type of types) for (const amount of amounts) {
        const app = await appRefuses(history, type, amount); const sql = await dbRefuses(d, type, amount);
        expect(sql, `${name} / ${type} / ${amount}: application=${app} database=${sql}`).toBe(app); checked++;
        await d.exec(`DELETE FROM public.transactions WHERE total_amount = ${amount} AND status = 'pending' AND created_at >= now() - interval '1 minute'`);
      }
      expect(checked).toBe(types.length * amounts.length);
    });
  }
});

describe("constants cannot drift between the application and the proposed migration", () => {
  it("cap, window and covered types are the same in deviceBinding.ts and in the proposed function and trigger", () => {
    expect(NEW_DEVICE_OUTFLOW_CAP).toBe(20_000); expect(NEW_DEVICE_WINDOW_HOURS).toBe(24);
    expect(UP_RAW).toMatch(/c_cap\s+CONSTANT numeric := 20000;/); const code = UP_RAW.split(/\r?\n/).filter(l => !l.trim().startsWith("--")).join(" "); expect(code.match(/now\(\) - interval '24 hours'/g)).toHaveLength(4);       // the restriction window, the spending window, the confirmed-outflow window and its updated_at prefilter
    const lists = [...UP_RAW.matchAll(/transaction_type IN \(([^)]*)\)/g)].map(m => m[1].replace(/['\s]/g, "").split(",").sort()); expect(lists).toHaveLength(4);          // the sum, the confirmed-outflow loop, the insert trigger WHEN and the update trigger WHEN
    for (const l of lists) expect(l).toEqual([...NEW_DEVICE_CAPPED_TRANSACTION_TYPES].sort());
  });
});
