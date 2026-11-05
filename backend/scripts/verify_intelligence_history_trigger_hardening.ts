import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — Surgical Intelligence History Hardening: live verification.
 *
 * Confirms, against real Supabase data, that the explicit-column-list
 * rewrite of the 4 previously-positional triggers (behavioral_metrics_history,
 * capacity_metrics_history, behavioral_signals_history, rule_definitions_history)
 * preserves exact existing behavior: INSERT writes no history, UPDATE writes
 * exactly one append-only history record with correctly captured values, and
 * repeated UPDATEs never duplicate or overwrite prior history.
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";

let passed = 0, failed = 0;
function pass(label: string, detail?: string) { passed++; console.log(`  \x1b[32m✓\x1b[0m ${label}${detail ? ` — ${detail}` : ""}`); }
function fail(label: string, detail?: string) { failed++; console.log(`  \x1b[31m✗\x1b[0m ${label}${detail ? ` — ${detail}` : ""}`); }

async function testTable(opts: {
  label: string;
  table: string;
  historyTable: string;
  idColumn: string;
  insertRow: Record<string, unknown>;
  updateField: { name: string; value1: unknown; value2: unknown };
  matchOn: (rowId: string) => Record<string, unknown>;
}) {
  const { label, table, historyTable, idColumn, insertRow, updateField, matchOn: matchOnFn } = opts;
  console.log(`\n${label}`);

  const { data: inserted, error: insertErr } = await (supabase as any)
    .from(table).insert(insertRow).select(idColumn).maybeSingle();
  if (insertErr || !inserted) { fail(`${table}: insert test row`, insertErr?.message); return null; }
  const rowId = inserted[idColumn];
  const matchOn = matchOnFn(rowId);
  pass(`${table}: insert test row`);

  const countHist = async () => {
    const { count } = await (supabase as any)
      .from(historyTable).select("history_id", { count: "exact", head: true })
      .match(matchOn);
    return count ?? 0;
  };

  const c0 = await countHist();
  if (c0 === 0) pass(`${historyTable}: no row after INSERT (correct)`);
  else fail(`${historyTable}: no row after INSERT`, `got ${c0}`);

  // UPDATE #1
  const { error: u1Err } = await (supabase as any)
    .from(table).update({ [updateField.name]: updateField.value1 }).eq(idColumn, rowId);
  if (u1Err) { fail(`${table}: UPDATE #1`, u1Err.message); return rowId; }
  const c1 = await countHist();
  if (c1 === 1) pass(`${historyTable}: exactly 1 row after UPDATE #1`);
  else fail(`${historyTable}: exactly 1 row after UPDATE #1`, `got ${c1}`);

  const { data: hist1 } = await (supabase as any)
    .from(historyTable).select(`${updateField.name}, history_id`).match(matchOn)
    .order("history_recorded_at", { ascending: false }).limit(1).maybeSingle();
  // hist1 captures OLD (pre-update-#1) value, i.e. the original insertRow value
  const origVal = insertRow[updateField.name];
  if (hist1 && JSON.stringify(hist1[updateField.name]) === JSON.stringify(origVal ?? null)) {
    pass(`${historyTable}: captured value matches pre-UPDATE-#1 state`, `${updateField.name}=${JSON.stringify(hist1[updateField.name])}`);
  } else {
    fail(`${historyTable}: captured value matches pre-UPDATE-#1 state`, `expected ${JSON.stringify(origVal)}, got ${JSON.stringify(hist1?.[updateField.name])}`);
  }

  // UPDATE #2 — append-only check
  const { error: u2Err } = await (supabase as any)
    .from(table).update({ [updateField.name]: updateField.value2 }).eq(idColumn, rowId);
  if (u2Err) { fail(`${table}: UPDATE #2`, u2Err.message); return rowId; }
  const c2 = await countHist();
  if (c2 === 2) pass(`${historyTable}: exactly 2 rows after UPDATE #2 (append-only)`);
  else fail(`${historyTable}: exactly 2 rows after UPDATE #2`, `got ${c2}`);

  const { data: histRows } = await (supabase as any)
    .from(historyTable).select("history_id").match(matchOn);
  const ids = new Set((histRows ?? []).map((r: any) => r.history_id));
  if (ids.size === (histRows ?? []).length && (histRows ?? []).length === 2) {
    pass(`${historyTable}: all history_id distinct (no overwrite)`);
  } else {
    fail(`${historyTable}: all history_id distinct`, JSON.stringify(histRows));
  }

  const { data: liveRow } = await (supabase as any).from(table).select(updateField.name).eq(idColumn, rowId).maybeSingle();
  if (liveRow && JSON.stringify(liveRow[updateField.name]) === JSON.stringify(updateField.value2)) {
    pass(`${table}: live row reflects the intended final value`, `${updateField.name}=${JSON.stringify(liveRow[updateField.name])}`);
  } else {
    fail(`${table}: live row reflects the intended final value`, JSON.stringify(liveRow));
  }

  return rowId;
}

async function main() {
  const email = `ZZ_TEST_history_hardening_${Date.now()}@chiuba.test`;
  const { data: authUser, error: authErr } = await (supabase as any).auth.admin.createUser({
    email, password: "TestPass123!", email_confirm: true,
  });
  if (authErr || !authUser?.user) { fail("create test auth user", authErr?.message); return finish(); }
  const userId = authUser.user.id;

  const cleanupIds: { table: string; idColumn: string; id: string }[] = [];

  try {
    await supabase.from("profiles").update({ full_name: "ZZ_TEST History Hardening Verify" }).eq("id", userId);

    // ── behavioral_metrics ──────────────────────────────────────────────
    const bmId = await testTable({
      label: "behavioral_metrics / behavioral_metrics_history",
      table: "behavioral_metrics", historyTable: "behavioral_metrics_history", idColumn: "id",
      insertRow: { user_id: userId, product_context: "combined", window_type: "30_day", window_start: new Date(0).toISOString(), window_end: new Date().toISOString(), current_streak: 0 },
      updateField: { name: "current_streak", value1: 0, value2: 5 },
      matchOn: () => ({ user_id: userId, window_type: "30_day" }),
    });
    if (bmId) cleanupIds.push({ table: "behavioral_metrics", idColumn: "id", id: bmId });

    // ── capacity_metrics ─────────────────────────────────────────────────
    const cmId = await testTable({
      label: "capacity_metrics / capacity_metrics_history",
      table: "capacity_metrics", historyTable: "capacity_metrics_history", idColumn: "id",
      insertRow: { user_id: userId, window_type: "30_day", window_start: new Date(0).toISOString(), window_end: new Date().toISOString(), total_inflow: 0 },
      updateField: { name: "total_inflow", value1: 0, value2: 5000 },
      matchOn: () => ({ user_id: userId, window_type: "30_day" }),
    });
    if (cmId) cleanupIds.push({ table: "capacity_metrics", idColumn: "id", id: cmId });

    // ── behavioral_signals (references real, pre-existing FK rows — never mutated) ──
    const { data: sampleEvent } = await supabase.from("events").select("id, event_type").limit(1).maybeSingle();
    const { data: sampleRule } = await supabase.from("rule_definitions").select("id").limit(1).maybeSingle();
    if (sampleEvent && sampleRule) {
      const bsId = await testTable({
        label: "behavioral_signals / behavioral_signals_history",
        table: "behavioral_signals", historyTable: "behavioral_signals_history", idColumn: "id",
        insertRow: {
          user_id: userId, event_id: sampleEvent.id, event_type: sampleEvent.event_type, rule_id: sampleRule.id,
          signal_core: "stability", signal_direction: "positive", intent_class: "good_intent", product_type: "daily_utilities",
          raw_signal: 0, adjusted_signal: 0, context_multiplier: 1,
        },
        updateField: { name: "notification_response_time_mins", value1: null, value2: 42 },
        matchOn: () => ({ user_id: userId }),
      });
      if (bsId) cleanupIds.push({ table: "behavioral_signals", idColumn: "id", id: bsId });
    } else {
      fail("behavioral_signals: could not find a real event/rule row to reference for the FK — skipping");
    }

    // ── rule_definitions (global table — throwaway test rule, never touches a real one) ──
    // The trigger also bumps NEW.version/effective_from/effective_until/updated_at
    // on every UPDATE (existing behavior, unrelated to this hardening pass,
    // left untouched) — id itself stays stable, so matching by id is valid.
    // The trigger's pre-existing WHEN clause (also untouched) only fires on
    // changes to enforcement-relevant fields — signal_value is one of them,
    // description is not, so signal_value is the correct field to mutate here.
    const rdId = await testTable({
      label: "rule_definitions / rule_definitions_history",
      table: "rule_definitions", historyTable: "rule_definitions_history", idColumn: "id",
      insertRow: { event_type: "airtime_purchase", outcome_status: "success", signal_core: "ZZ_TEST_hardening_verify", signal_value: 0, description: "ZZ_TEST throwaway rule for trigger-hardening verification", is_active: false },
      // value1 must genuinely differ from the insert-time value (0) — the
      // trigger's pre-existing WHEN clause only fires on a real change.
      updateField: { name: "signal_value", value1: 50, value2: 99 },
      matchOn: (rowId) => ({ id: rowId }),
    });
    if (rdId) cleanupIds.push({ table: "rule_definitions", idColumn: "id", id: rdId });
  } finally {
    for (const c of cleanupIds) {
      // The *_history tables are append-only at the database level (migration 20261103110000): their rows for this ZZ_TEST fixture are retained, never deleted.
      await supabase.from(c.table).delete().eq(c.idColumn, c.id);
    }
    await supabase.from("profiles").select("id").eq("id", userId); // no-op keep-alive read, harmless
    await (supabase as any).auth.admin.deleteUser(userId);
  }

  finish();
}

function finish() {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
