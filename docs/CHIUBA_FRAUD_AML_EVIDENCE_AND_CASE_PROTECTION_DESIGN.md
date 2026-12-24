# CHiUBA: Evidence and Case Protection Design (FAD-02)

3 December 2026. **Design only. FAD-02 is not approved.**

## 1. Current structures

| Structure | Writers found | Protection | Weakness |
|---|---|---|---|
| `aml_cases` (id, user, status, priority, reason, assigned_to, metadata, timestamps) | auto escalation (`lib/fraud.ts`), sanctions (`lib/sanctionsScreening.ts`), admin assign and resolve | delete and truncate blocked (development, Phase 1) | **resolve replaces `metadata`**, destroying detections and evidence; no check of current status |
| `str_reports` (details, status, review and submit fields) | `lib/compliance.ts`, admin review and submit | weak | status overwritten; no event history; no filing proof |
| `fraud_flags` | rules, sanctions, admin resolve | weak | resolve sets status only; effect on risk unchanged |
| `risk_signals`, `risk_profiles` | scoring | profiles overwritten (history tables exist for other engines) | basis of a past decision may be lost |
| `sanctions_checks` | screening | append-only | good |
| `admin_actions` | admin audit | append-only and no-truncate triggers | good; reuse |
| Audit reliability (`lib/auditReliable.ts`) | intent-first, completion, best-effort, fallback and paging | built | use it |

## 2. Rules the design must meet
Original evidence is never changed; resolution is a new event; every decision has actor, time, reason and evidence; overrides are visible; reading sensitive records is controlled and logged; no deletion until a confirmed legal rule says so; a failed write is reported as failed.

## 3. Smallest change

1. **One new append-only table, `case_events`**: id, case type and id, event type (opened, evidence_added, assigned, note, decision, resolution, reopened, override, report_filed, report_dismissed, access_export), actor, actor type, server time, reason, evidence references, previous status, new status, payload, content hash. Blocked from update, delete and truncate with the existing `audit_block_mutation` pattern.
2. **One database function per transition**: checks the expected current status, writes the event and the status change together, or neither.
3. **Freeze original fields**: a trigger refusing changes to `aml_cases.user_id, reason, created_at` and evidence keys in `metadata`; likewise `str_reports.details` and `fraud_flags.metadata`. Corrections are new events.
4. **Application**: resolve stops writing `metadata`; audit intent is written first for these actions.
5. **Read access**: case, report and sanctions views write an access record; support sees a neutral marker; export is itself an event.
6. **Evidence references**: ids of transactions, ledger entries, screening checks and a snapshot of rule version and inputs; copy only what could later change.
7. **Existing records**: never rewritten. Add one `opened` event per existing case stating that history before the change is not guaranteed.

Not included: hash chaining across tables, a new case product, new scores.

## 4. Failure behaviour

| Failure | Behaviour |
|---|---|
| Event or status write fails | whole transition rolls back; user sees failure; nothing reported as resolved |
| Audit intent cannot be written | action refused (existing Tier A behaviour) |
| Completion audit fails | fallback and page; the case event is already durable |
| Evidence source unavailable | case stays open; note recorded; no adverse or clearing decision |
| Duplicate request | status check makes the second a no-op with a stable answer |
| Read log fails | sensitive view refused (recommended); decide |

## 5. Retention
MLPPA s.8 and the CBN AML Regulations indicate at least five years (applicability to Chiuba unconfirmed). Keep everything; no deletion job; start date, biometric material and erasure requests are counsel questions. Account closure must not remove or orphan case records (S7-L1, FAD-16). Storage location must satisfy localisation once applicable.

## 6. Interim (needs no code; needs your agreement)
Do not resolve any AML case until built. If one must be resolved, first export the full row with time and your reason to a protected file and record its hash.

## 7. Work package
Files: migration (new table, function, triggers; **database migration protocol applies, including verified backup**), `routes/admin.ts` case, report and flag routes, `lib/fraud.ts`, `lib/sanctionsScreening.ts`, dashboard case screens, tests.
Tests first (FAD-15): reproduce overwrite; then update and delete refused; transition atomic under injected failure; concurrent resolve; existing evidence intact; access logged; frozen suites unaffected.
Acceptance: no path can alter original evidence, proven on a disposable database before any hosted apply.

Status: FG-03, FG-04, FG-09 **VERIFIED earlier; DESIGN COMPLETE; FOUNDER DECISION REQUIRED (FAD-02, FAD-15)**.
