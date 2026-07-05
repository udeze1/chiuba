CHIUBA SYSTEM ARCHITECTURE (MASTER MODEL)
==========================================
This is the full 21-layer architecture that the CHiUBA backend was derived from.
Use this to understand what has been built, what is in progress, and what remains.

---

LAYER 1 — IDENTITY & TRUST FOUNDATION (Human Layer)
The root of all system trust.
Core systems: users, profiles, authentication, sessions, devices, roles & permissions,
identity_verification (BVN, NIN, selfie, liveness, phone, address)
Purpose: Define "who exists in the system" and how strongly they are trusted.

---

LAYER 2 — KYC & COMPLIANCE VERIFICATION ENGINE
Regulatory trust gateway.
Core systems: kyc_profiles, verification_attempts, identity_documents, bvn_checks,
nin_checks, sanctions_checks
Logic: Tiered access (Tier 1 / 2 / 3 wallets). Provider integrations (Mono, Smile Identity, Dojah, Prembly)
Purpose: Convert identity into regulated financial eligibility.

---

LAYER 3 — WALLET SYSTEM (VALUE REPRESENTATION LAYER)
The "balance illusion" layer.
Core systems: wallets, wallet_accounts, balances (computed not stored), holds, reserves
Principle: Balance = SUM(credits - debits)
Purpose: Represent user value safely without trusting a single number.

---

LAYER 4 — LEDGER ENGINE (CORE TRUTH SYSTEM)
The financial heart.
Core systems: ledger_entries (debit/credit), immutable records, reconciliation logic,
idempotency controls, audit trails
Principle: Every movement must always be double-entry.
Purpose: Absolute source of financial truth.

---

LAYER 5 — TRANSACTION ENGINE (MOVEMENT SYSTEM)
Executes money operations.
Core systems: transactions, transaction_attempts, payment_reference, settlement_batches,
state machine (pending → success → failed → reversed)
Purpose: Handle all financial actions safely and consistently.

---

LAYER 6 — PAYMENT GATEWAY INTEGRATION LAYER
External financial rails.
Systems: VFD MFB (primary), Paystack, Flutterwave, Moniepoint, Interswitch,
NIP / Bank APIs / USSD / POS, Airtime APIs, Bank transfer rails
Core logic: webhooks, retries, reconciliation, failure recovery
Purpose: Connect internal system to real-world money networks.

---

LAYER 7 — AML & FRAUD ENGINE (INTELLIGENCE LAYER)
Risk detection system.
Core systems: risk_scores, behavioral_signals, suspicious_activity, device_fingerprints, blocked_accounts
Detects: fraud rings, velocity attacks, smurfing, abnormal transfers
Purpose: Protect system from abuse and financial crime.

---

LAYER 8 — RULE ENGINE (DECISION BRAIN)
System control logic.
Decisions: allow, block, freeze, limit, escalate
Inputs: transaction data, risk signals, identity strength
Purpose: Real-time system decision-making layer.

---

LAYER 9 — NOTIFICATION SYSTEM
User communication layer.
Channels: SMS, push, email, WhatsApp
Events: OTP, transfers, fraud alerts, KYC updates
Purpose: Keep users informed in real-time.

---

LAYER 10 — COMPLIANCE & REGULATORY LAYER
Legal and audit backbone.
Includes: audit logs, STR reports, CBN compliance tracking, data retention policies, consent records
Purpose: Make system regulator-ready.

---

LAYER 11 — RECONCILIATION SYSTEM
Financial correctness validator.
Compares: internal ledger, bank records, processor records
Detects: missing funds, duplicates, settlement delays
Purpose: Ensure no mismatch between systems.

---

LAYER 12 — TREASURY & LIQUIDITY ENGINE
Financial stability layer.
Manages: float distribution, reserves, settlement timing, liquidity health
Purpose: Ensure system never runs out of operational cash.

---

LAYER 13 — CREDIT & TRUST SCORING ENGINE
Behavioral financial intelligence.
Inputs: repayment history, wallet behavior, social trust, consistency patterns
Outputs: credit limits, risk tiers, lending eligibility
Purpose: Convert behavior into financial power.

---

LAYER 14 — EVENT SYSTEM (MESSAGING ARCHITECTURE)
System communication backbone.
Events: transaction.created, wallet.credited, fraud.detected
Tools: queues, Kafka / Redis streams
Purpose: Enable real-time system coordination.

---

LAYER 15 — ANALYTICS & INTELLIGENCE LAYER
System awareness layer.
Tracks: usage, retention, fraud rates, liquidity health, financial flow patterns
Purpose: Understand system behavior at scale.

---

LAYER 16 — ADMIN & OPERATIONS DASHBOARD
Internal control panel.
Functions: freeze accounts, reverse transactions, manage KYC, handle disputes
Purpose: Human oversight of system operations.

---

LAYER 17 — CUSTOMER SUPPORT SYSTEM
User resolution layer.
Includes: tickets, disputes, chargebacks, escalation flows
Purpose: Resolve user problems and financial conflicts.

---

LAYER 18 — SECURITY LAYER
System protection core.
Includes: encryption, tokenization, RBAC, rate limiting, key rotation, DDoS protection
Purpose: Protect data, money, and system integrity.

---

LAYER 19 — INFRASTRUCTURE & DEVOPS
Physical system backbone.
Includes: servers, databases (PostgreSQL), Redis, Docker / Kubernetes,
CI/CD pipelines, monitoring + logging, backups + failover
Purpose: Keep system alive, scalable, and stable.

---

LAYER 20 — SYSTEM INTELLIGENCE & CONTROL LAYER (OBSERVABILITY + AUDIT CORE)
Unified system awareness and control brain.
Core systems: observability_engine (logs, metrics, traces), system_health_monitor,
risk_aggregation_engine, fraud_signal_correlation, reconciliation_drift_monitor,
ledger_integrity_watch, error_tracking_system, audit_event_capturer
Outputs: system_health_status, risk_score, anomaly_alerts, audit_log_stream, state_recommendation
Built from: EVENTS + RISK + TRANSACTIONS + LEDGER + RECONCILIATION + INFRA + DECISIONS
Layers that feed Layer 20:
  - Layer 14 (Event System) — raw "what just happened" data
  - Layer 7 (Fraud & AML) — "this might be dangerous"
  - Layer 5 (Transaction Engine) — "what is happening in money movement"
  - Layer 4 (Ledger Engine) — "what is actually true financially"
  - Layer 11 (Reconciliation) — "does everything match reality?"
  - Layer 19 (Infrastructure) — "is the system itself stable?"
  - Layer 8 (Rule Engine) — "what actions the system already took"
Purpose: Real-time unified view of entire system state. Single source of truth for safety, risk, and audit.

---

LAYER 21 — MAINTENANCE MODE SYSTEM (GLOBAL SAFETY STATE)
System-wide control state machine.
States: Normal, Degraded, Maintenance, Emergency Lockdown
Triggers: fraud spikes, ledger mismatch, gateway failure, reconciliation issues
Purpose: Protect money integrity during system instability.

---

FINAL SYSTEM SUMMARY
Chiuba is:
A trust-driven financial coordination infrastructure where identity, behavior, and group
dynamics are converted into financial access through a layered ledger-based system
protected by real-time intelligence, compliance, and system-wide safety states.

---

BUILD STATUS (as of July 2026)
==============================

BUILT (production-ready backend code exists):
  Layer 1  — Identity & Trust Foundation        DONE
  Layer 2  — KYC & Compliance Engine            DONE (basic — BVN wired, provider mock)
  Layer 3  — Wallet System                      DONE
  Layer 4  — Ledger Engine                      DONE (immutable, SHA-256 hash chain)
  Layer 5  — Transaction Engine                 DONE (state machine via Postgres RPCs)
  Layer 6  — Payment Gateway                    DONE (VFD MFB — mock mode, live pending sandbox)
  Layer 13 — Credit & Trust Scoring Engine      DONE (full intelligence pipeline)
             - behavioral_signals               DONE
             - behavioral_metrics (8 dimensions) DONE
             - capacity_metrics                 DONE
             - trust_engine (confidence-dampened, velocity-capped) DONE

PARTIAL (table/structure exists, full logic not yet built):
  Layer 7  — AML & Fraud Engine                 PARTIAL (behavioral signals exist, full AML not built)
  Layer 8  — Rule Engine                        PARTIAL (rule_definitions seeded, enforcement routes not built)
  Layer 10 — Compliance & Regulatory            PARTIAL (audit events exist, STR/CBN reporting not built)
  Layer 14 — Event System                       PARTIAL (events table exists, no Kafka/Redis streams yet)

NOT YET BUILT:
  Layer 9  — Notification System                NOT BUILT
  Layer 11 — Reconciliation System              NOT BUILT
  Layer 12 — Treasury & Liquidity Engine        NOT BUILT
  Layer 15 — Analytics & Intelligence Dashboard NOT BUILT
  Layer 16 — Admin & Operations Dashboard       NOT BUILT
  Layer 17 — Customer Support System            NOT BUILT
  Layer 18 — Security Layer (full)              NOT BUILT (basic helmet/CORS in place)
  Layer 19 — Infrastructure & DevOps            NOT BUILT
  Layer 20 — System Observability Core          NOT BUILT
  Layer 21 — Maintenance Mode System            NOT BUILT

PRE-LAUNCH BLOCKERS (must do before go-live):
  - Re-enable RLS on all backend tables
  - Rotate service role key
  - Regenerate schema.ts
  - Wire real VFD (set VFD_MOCK_MODE=false)
  - Set NODE_ENV=production
