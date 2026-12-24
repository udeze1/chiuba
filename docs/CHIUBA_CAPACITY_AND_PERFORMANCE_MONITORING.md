# CHiUBA capacity and performance monitoring

**Priority: HIGH (founder requirement, 15 December 2026).** Status: partly built, NOT deployed, NOT proven on a host; **PARKED 15 December 2026 with four open decisions (section 11).** CHiUBA has not launched and is not approved to hold real money.

## 1. Requirement
Infrastructure monitoring (service availability, CPU, memory, restarts, resource pressure, hosting failures) and application monitoring (API latency incl. p95, error rates, timeouts, database health, scheduler execution and delays, failed critical transactions, payment-provider failures, reconciliation discrepancies, integrity failures) inside the EXISTING operations dashboard, with severity alerts (Critical, High, Medium, Low), configurable thresholds and sustained-duration rules, deduplication, acknowledgement, history, ownership, escalation, resolution, auditable incident records, response guidance, and notification through an independently verified channel. Alert before exhaustion wherever measurable. Monitoring failure must degrade gracefully.

## 2. What exists today (IMPLEMENTED, LOCALLY VERIFIED, NOT DEPLOYED)
| Part | Where | State |
|---|---|---|
| Request metrics (5xx rate, abandoned requests, latency histogram, p50/p95/p99 as bucket upper bounds; health probes excluded; no request content stored) | `backend/src/lib/monitoring/appMetrics.ts` | built, tested |
| Process sampler (memory, CPU as % of the plan's allowance, event-loop lag p99, uptime) | same | built, tested |
| Rule engine: 18 rules in 3 layers, severity ladders, sustained duration, clear duration, deduplication (one incident per rule), severity raise, auto-resolve, unknown-is-not-healthy, acknowledgement, ownership, manual resolution with a mandatory note, escalation, notification-failure handling, validated threshold overrides | `monitoringEngine.ts` | built, 16 tests |
| Database signals (restarts, failed transactions, payments pending > 30 min, critical/high reconciliation mismatches, open critical integrity events, essential scheduler failures, provider failure rate) | `collectors.ts` | built; tested against a stub database, NOT against the live database |
| Admin API: `GET /admin/monitoring/status`, `GET /incidents`, `POST /incidents/:id/acknowledge|assign|resolve`, `PUT /rules/:ruleId` (change needs `manage_system` AND an audit record written first; audit unavailable = change refused) | `routes/adminMonitoring.ts` | built, tested |
| Dashboard page "Monitoring & Alerts" (auto-refresh 30 s, open incidents with response guidance and timeline, rules table, limits panel) | `ops-dashboard/src/pages/MonitoringPage.tsx` | built, typechecks; NOT viewed in a browser |
| Durable incident store | `supabase/proposed/monitoring_incidents_PROPOSED.sql` | PROPOSED, NOT APPLIED (validated on a throwaway in-process Postgres; enforces one open incident per rule) |

## 3. Host-native versus application monitoring
**Host-native (Render; read 15 Dec 2026 from Render's own documentation pages; confirm in the dashboard):**
- CPU and memory graphs: all services except static sites; retention 7 days (Hobby workspace), 14 (Pro), 30 (Scale/Enterprise).
- HTTP request graphs exist for web services, but **response latency (p50/p75/p90/p99) requires a Pro workspace or higher.**
- **No threshold alerts on CPU, memory or latency are documented.** Documented notifications are service EVENTS by email and/or Slack: build/deploy failed, a running service became unhealthy, an unhealthy service became healthy, deploy live, repeated start failure (suspension), cron/job failure, disk over 80%. **Out-of-memory kills and restarts are not listed as notification events.** Webhook notifications: Pro (one destination).
- Health checks: HTTP 2xx/3xx within 5 s; 15 s of failures stops routing; 60 s of failures restarts the instance (and notifies). `/health` (database probe bounded at 5 s) must NOT be used as the host check: a slow database could restart a healthy process. Use `/health/live`.
- Metrics streaming (OpenTelemetry) requires Pro or higher; its price is not stated on the pages read.
**Application-level (this build):** the table in section 2. It sees what the process sees; it is lost on restart; it cannot see platform failures. The two layers are complementary: Render tells you the host failed, the application tells you customers are suffering.

## 4. Initial thresholds (starting points; NOT measured capacity). CORRECTION 15 Dec 2026: written for a 512 MB / 0.5 CPU service (Starter); the staging plan is now Render Free = 512 MB / 0.1 CPU, so the CPU rule will be noisy and every threshold is provisional until D4 (section 11) is closed
Memory and CPU are percentages of the allowance (`MONITORING_MEMORY_LIMIT_MB`=512, `MONITORING_CPU_CORES`=0.1 on Render Free, 0.5 on Starter), not of the host machine. Level = value held for the sustained time.
| Rule | Medium | High | Critical |
|---|---|---|---|
| Memory % of allowance | ≥70 for 15 min | ≥80 for 5 min | ≥90 for 2 min |
| CPU % of allowance | ≥80 for 15 min | ≥95 for 10 min | — |
| Event-loop lag p99 | ≥200 ms for 5 min | ≥1000 ms for 2 min | — |
| Restarts per hour | ≥2 | ≥4 | — |
| p95 latency (5-min window, ≥20 requests) | ≥1000 ms for 10 min | ≥2500 ms for 5 min | — |
| 5xx rate (≥20 requests) | ≥2% for 10 min | ≥5% for 5 min | ≥20% for 2 min |
| Abandoned requests / 5 min | ≥10 | ≥50 | — |
| Database not answering | — | 60 s | 180 s |
| Database latency | ≥800 ms for 10 min | ≥2000 ms for 5 min | — |
| Essential jobs with a failed run (30 min) | ≥1 for 15 min | ≥3 for 10 min | — |
| Failed transactions / 15 min | ≥5 | ≥15 | ≥40 |
| Provider payments pending > 30 min | ≥1 for 10 min | ≥5 for 5 min | ≥20 for 5 min |
| Provider failure rate | ≥10% | ≥25% | ≥50% |
| Open critical reconciliation mismatch / critical integrity event | — | — | ≥1 immediately |
| Open high reconciliation mismatch | — | ≥1 | — |
| Monitoring blind (unreadable signals) / notifications failing | Low/Medium | Medium/High | — |
Every threshold can be changed within hard bounds through `PUT /admin/monitoring/rules/:ruleId` (audited); a rule with a Critical level cannot be switched off; a higher level may not have a lower threshold than a lower level.

## 5. Behaviour rules
- **Unknown is never healthy.** An unreadable signal opens nothing, clears nothing, resolves nothing, and is counted as "monitoring blind". Signals unknown by design (scheduler off, provider in mock mode, fewer than 20 requests, first seconds after start) are listed separately and are NOT counted as blind.
- **Deduplication:** one open incident per rule; repeated breaches only raise its occurrence count; a higher sustained level raises the SAME incident's severity.
- **Escalation:** unacknowledged past the rule's period, severity rises one level and the incident is re-notified, once per period. Acknowledged incidents are not escalated.
- **Manual resolution** needs a note of at least 10 characters. If the condition persists a new incident opens after the sustained time.
- **Graceful failure:** every monitoring step is caught; a failed read is an unknown signal; a failed notifier is recorded on the incident and raises the "notifications failing" rule; monitoring never affects request handling; `MONITORING_DISABLED=true` turns it off.

## 6. Response procedures (first actions are in each incident's guidance on the dashboard)
Critical: acknowledge within 15 minutes, take ownership, read the incident's guidance, decide hold/maintenance mode for money movement if a money rule is Critical, resolve with a note. High: acknowledge within 1 hour. Medium: same working day. Low: weekly review. While no independent channel exists (section 8) a named person must open the page at fixed times (start, midday, end of day) during any test period.

## 7. Upgrade criteria (from the CURRENT plan to the first paid plan; staging is Render Free, no Starter subscription during staging; production plan selection is measurement-based)
Not automatic at any number of groups. Upgrade when MEASURED, on the staging or real service, any of: memory above 80% of the allowance for 5 minutes on two separate days, or any out-of-memory restart; CPU above 80% for 15 minutes on two separate days; p95 latency above 1000 ms for 10 minutes with the database healthy; event-loop lag p99 above 200 ms for 5 minutes during a statement or scheduler run; two or more restarts in an hour from resource causes; an essential scheduled job taking longer than half its interval. Before the scheduler is switched on with real data, run it on staging with synthetic data for at least one week and record the peak memory and CPU; the first-10-groups decision is made from that record, not from this document.

## 8. Notification channel: BLOCKED
Alerts currently go to the service log (`[MONITORING_ALERT]` lines) and the dashboard only. **No independently verified human channel exists.** The existing admin alert path (`alertOpsAdmins`) uses registered canonical events; adding a monitoring event to the frozen registry needs founder approval, and delivery to a device is not verified (`verify_admin_alert_delivery.ts` has not been run against a live device). Options for the founder: (a) approve a registry event reusing the existing push→SMS→WhatsApp ladder, then verify one delivery end to end; (b) a Render email/Slack notification for host events (free of code; events only); (c) an external uptime monitor on `/health` (cost and vendor to be chosen). Do not describe monitoring as alerting a person until one of these is verified.

## 9. External dependencies and costs
Render email/Slack event notifications: no price stated; latency graphs and webhooks need a Pro workspace (price not stated on the pages read: confirm). External uptime monitoring: optional, not selected, cost unknown. Supabase dashboard reports are Supabase's own view of the database. Nothing here spends money.

## 10. What is NOT proven
Behaviour on a real host; real traffic; the live database queries in `collectors.ts`; the dashboard page in a browser; durable incident history (in-memory today); delivery of any notification to a person; multi-instance behaviour (each instance would hold its own metrics and incidents: keep ONE instance).

## 11. OUTSTANDING FOUNDER DECISIONS (monitoring discussion closed and PARKED, 15 December 2026)
No further monitoring implementation is authorised until these are decided. The high-priority requirement itself is unchanged: **infrastructure alerts and CHiUBA application alerts belong in the operational dashboard** (`ops-dashboard`, page "Monitoring & Alerts"), with severity levels, deduplication, acknowledgement, ownership, escalation, history and audit.

**Latest hosting decision (founder, 15 December 2026): Render FREE for staging. No Render Starter subscription during staging. Production plan selection remains measurement-based** (section 7 criteria, applied to measurements, not to this document). This supersedes the earlier "Render Starter for staging" recommendation wherever it appears in this repository.

**What exists locally (uncommitted, NOT deployed) versus what is unverified.** Built and tested locally: request metrics, process sampler, 18-rule engine, signal collectors, `/admin/monitoring` API, "Monitoring & Alerts" page source (typechecks). Unverified: the page in a browser, the collectors against the live database, any behaviour on a host, durable history, delivery of any alert to a person.

| # | Decision | Status | Depends on | Evidence required to close | Approval needed |
|---|---|---|---|---|---|
| D1 | **Durable incident storage.** Incidents and threshold changes are in memory and vanish on restart (and, on Render Free, on every spin-down). | OPEN. Proposed migration `supabase/proposed/monitoring_incidents_PROPOSED.sql` exists, checked on a throwaway in-process Postgres only (one open incident per rule; resolved needs a note). NOT applied. No code reads or writes it; the adapter is not written. | Founder approval; the database migration protocol (tracked migration, apply to Chiuba_dev, history entry, hosted catalog check, backup-first gate). | Adapter written and tested; migration applied with hosted evidence; an incident survives a backend restart; RLS check shows no anon/authenticated access; audit rows still written. | Written approval naming the migration file and the target project. |
| D2 | **Alert notification channel.** Service logs and a dashboard page are NOT operational alerting: nobody is paged. | OPEN. Options: (a) a registered canonical event reusing the existing push→SMS→WhatsApp admin path (`alertOpsAdmins`); (b) Render email/Slack notifications for host events only (no threshold alerts); (c) an external uptime/alert service. | Founder choice of channel and named recipients; for (a) an impact analysis and approval because the event registry is frozen, and a live-device delivery run (`verify_admin_alert_delivery.ts` has never been run on a device); for (b) a Render workspace setting; for (c) a vendor and a cost. | One real test alert received by a named person on the chosen channel, with time sent and time acknowledged; a failure drill (channel down) that produces the "notifications failing" alert; documented recipient and escalation list. | Choice of channel; permission for one test alert; approval of any cost. |
| D3 | **Dashboard browser verification.** | OPEN. The page typechecks and the API is unit-tested; it has never been opened in a browser. | A running backend and dashboard (local or staging); an admin account with `manage_system` and one without. | Inspection record (screenshots) of: first load, empty state, a forced incident, acknowledge, assign owner, resolve with a note (refused under 10 characters), a refusal for an admin without `manage_system`, audit rows written, the 30-second refresh, the error state with the backend stopped, a phone-width view. | Permission to run the dashboard against a local or staging backend. |
| D4 | **Infrastructure monitoring on Render Free: facts, assumptions, thresholds.** | OPEN. Render's documentation (read 15 Dec 2026) says: Free = 512 MB RAM and **0.1 CPU**; spins down after 15 minutes without inbound traffic and takes about one minute to start; 750 free instance hours per workspace per month; one instance only; no persistent disk; may be restarted at any time; outbound SMTP ports 25/465/587 blocked (irrelevant: email goes through Supabase and Termii over HTTPS). CPU and memory graphs: listed for "all services except static sites" with no stated free-instance exclusion; Hobby retention 7 days; latency graphs need Pro; no threshold alerts documented; event notifications (email/Slack) not described for free instances. **Earlier documents assumed 0.5 CPU (that is Starter): the correct allowance for Free is 0.1 CPU and `MONITORING_CPU_CORES` must be 0.1.** | The staging service existing on Render Free; a test period. | (1) A screenshot or note of which graphs and notifications a FREE service actually shows; (2) measured cold-start time; (3) measured peak memory and CPU over a test period; (4) a recorded decision on how the rules treat spin-down: the in-memory state resets at every spin-down, so sustained-duration rules cannot span idle periods, and the "restarts per hour" rule will count every spin-up as a restart; (5) final alert and upgrade thresholds written into section 4 and 7 from those measurements. | Founder confirmation of the final thresholds and of the production-plan trigger. |

**Free-plan consequences already known (not hypotheses):** a spun-down service takes about a minute to answer, but a Supabase Auth hook has a **5-second** budget, so the first hook call after an idle period fails; staging must be warmed before any hook test and a real-message test must never be attempted against a cold service. The staging smoke script now allows 90 seconds for the first request for the same reason.
