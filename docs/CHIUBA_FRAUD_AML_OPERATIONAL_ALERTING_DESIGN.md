# CHiUBA: Operational Alerting and Ownership Design

3 December 2026. **Design only.** The founder operates alone. No person, team or provider is appointed.

## 1. What exists
`lib/scheduler.ts` pages for failed essential jobs through `alertOpsAdmins` (`lib/opsAlerts.ts`), throttled to once per six hours per job. Its "reached anyone" result means **an event was recorded for at least one active admin**, not that a message arrived. Real push, SMS and email delivery is NOT VERIFIED. Fraud flags, AML cases, report drafts and holds do not use it.

## 2. Chain for every critical event

| Step | Design |
|---|---|
| Event | emitted by the source after its own write succeeds |
| Durable record | an item in one operations queue with type, severity, deadline, owner, state; the queue is the source of truth |
| Delivery attempt | through the existing notification platform and a second independent route |
| Confirmation | provider receipt where available; otherwise **owner acknowledgement**; no acknowledgement means undelivered |
| Escalation | resend, second route, then breach record; daily summary of open and overdue items |
| Recovery | sweep re-creates items missing for source records (job, coverage check) |
| Audit | every attempt, acknowledgement, breach and closure appended |
| Watching the watcher | an outside heartbeat check that alerts if the system goes silent (external service: needs your decision) |

A failed alert never switches off a protective control and never lets a held or screened payment through.

## 3. Event table

| Critical event | Severity | Deadline | If unacknowledged | Safe with one founder? | Needed outside |
|---|---|---|---|---|---|
| Sanctions possible match | critical | report promptly | suspension stays; breach | **No** | cover person; VFD; counsel |
| Sanctions confirmed | critical | 24h (LAW) | freeze stays; statutory breach | **No** | same |
| Suspicion needing assessment / STR | critical | examination 72h; report 24h (guideline and LAW; counsel) | breach | **No** | same; NFIU access |
| Large-transaction report | high | 7 days (LAW, if applicable) | breach | with reminders, fragile | VFD or cover |
| Personal data breach | critical | 72h to NDPC (LAW) | breach | **No** | cover; counsel; host |
| Customer fraud report | critical | acknowledge 24h (VFD duty; ours open) | victim loses recovery chance | **No** out of hours | VFD fraud desk or contracted cover |
| VFD restriction or fraud notice | high | agreed | funds mishandled | **No** | VFD contacts |
| Single-payment hold | high | 24h | auto-cancel | Yes | none |
| Activity or account restriction | high | 72h | stays, narrowed, escalated | **Fragile** | counsel |
| PIN or recovery case | medium | publish a time | customer stays locked | single approval yes; lost number (two) **No** | second person |
| Essential job failure | high | same day | silent money errors | Fragile | outside heartbeat |
| Reconciliation mismatch | high | same day | undetected loss | Fragile | accountant or reviewer |
| Backup failure | high | same day | no recovery | Fragile | off-device custody |

## 4. Capabilities that cannot safely operate with one founder
Sanctions freeze and report; suspicion reporting; out-of-hours fraud intake; breach notification; independent review or maker-checker where required; two-approval recovery and other two-person controls; guaranteed cover during illness, travel or sleep.

An alert does not supply a reviewer.

## 5. External arrangements to obtain (options, none chosen)
(a) a named, trained second authorised person; (b) a written VFD arrangement taking specific duties with response times; (c) a contracted compliance or fraud-desk service (outsourcing does not move legal responsibility); (d) counsel on call; (e) outside uptime and heartbeat monitoring.
Until (a) or (b) covers the critical rows: **no real customers or real money.**

## 6. Work package and tests
Files: new queue table (migration protocol), `lib/opsAlerts.ts`, `lib/scheduler.ts`, emitters in fraud, sanctions, holds, support; dashboard queue.
Tests: item created for every source event; failed delivery leaves item open; acknowledgement recorded; overdue produces breach; sweep recreates missing items; protective behaviour unchanged with alerting off; one **real** delivery drill to the founder's device before reliance.

Status: **DESIGN COMPLETE (internal chain); DESIGN GAP (cover); EXTERNAL DEPENDENCY REQUIRED; real delivery NOT VERIFIED.**
