# CHiUBA and VFD: Fraud and AML Responsibility Matrix (Phase 2)

Dated 3 December 2026. **No signed VFD agreement, SLA, outsourcing schedule or written compliance allocation was available.** VFD API documents describe capabilities, not duties; the only relevant item seen is BVN consent that places an account on post-no-debit until completed (`VFD_API_REFERENCE.md`). Nothing below is a confirmed contractual allocation.

"Confirmed" in the Chiuba column means Chiuba's code or documents show it doing something, not that the law or a contract assigns it. "Statutory (VFD)" means a duty VFD has as a CBN-licensed institution for its own business; how it reaches Chiuba customers is still to be confirmed. Questions VQ-F and CQ-F are listed in the Phase 2 report.

| # | Activity | Chiuba role | VFD role | Legal owner | Operational owner (today) | Evidence | Gap | Confirmation |
|---|---|---|---|---|---|---|---|---|
| VM-01 | Identification and verification | Confirmed: collects, orchestrates, one identity per account | Unknown contract; statutory (VFD) for accounts it opens | VFD for its accounts; Chiuba status unverified | Founder (code) | KYC stages; `lib/identityClaims.ts` | Provider mock; BVN access limited to licensed institutions | VQ-F01, CQ-F01 |
| VM-02 | Customer due diligence | Confirmed: tiers and limits | Statutory (VFD) | Relying institution keeps ultimate responsibility (CDD reg 20(2)) | Founder | `lib/rules.ts` CBN_LIMITS | Reliance not documented | VQ-F01 |
| VM-03 | Enhanced due diligence | Proposed | Statutory (VFD) | Unverified | Nobody | none | No process | VQ-F02 |
| VM-04 | Sanctions screening | Confirmed: onboarding and batch, mock list | Statutory (VFD) | Freeze and NSC report: all persons, so both | Nobody effective | `lib/sanctionsScreening.ts` | No live list, no pre-transaction check | VQ-F04, CQ-F04 |
| VM-05 | PEP screening | Unknown | Statutory (VFD) | Unverified | Nobody | none | Absent | VQ-F04 |
| VM-06 | Adverse media | Unknown | Statutory under Baseline Standards capability | Unverified | Nobody | none | Absent | VQ-F04 |
| VM-07 | Ongoing screening and rescreening | Confirmed: job exists, last evidenced run once | Unknown | Unverified | Nobody monitoring | scheduler runs | FG-12 | VQ-F04 |
| VM-08 | Transaction monitoring | Confirmed: rules on Chiuba ledger | Statutory (VFD) on its rails; cannot see internal wallet-to-wallet or group movements unless sent | Unverified; internal movements visible only to Chiuba | Nobody reviewing | `lib/fraud.ts` | FG-08, FG-27 | VQ-F06 |
| VM-09 | Fraud detection and prevention | Confirmed: device binding, limits, flags | Statutory (VFD): enterprise fraud monitoring | VFD under S12; Chiuba unverified | Founder | `lib/deviceBinding.ts` | FG-26, FG-27 | VQ-F08 |
| VM-10 | AML investigations | Confirmed: case tables and routes | Unknown | Unverified | Founder, no review evidenced | `routes/admin.ts` | FG-03, FG-11 | VQ-F06, CQ-F06 |
| VM-11 | Restrictions (account or payment) | Confirmed: Chiuba blocks actions in its app | Unknown: PND or freeze on virtual account | Unverified | System, automatic | `lib/rules.ts` | FG-01, FG-05 | VQ-F09, CQ-F07 |
| VM-12 | Release and recovery | Confirmed: partial (withdrawal release only) | Unknown | Unverified | Founder | `lib/withdrawalRelease.ts` | FG-06, FG-25 | VQ-F09 |
| VM-13 | Suspicious transaction reporting | Confirmed: internal drafts only | Statutory (VFD) | VFD for itself; Chiuba's own duty open | Nobody | `lib/compliance.ts` | FG-14 | VQ-F07, CQ-F01, CQ-F03 |
| VM-14 | Regulatory engagement (CBN, NFIU, NSC, NDPC) | Proposed for data protection; otherwise unknown | Statutory (VFD) for banking | Split, unverified | Founder | none | No contact map | VQ-F10 |
| VM-15 | Recordkeeping and evidence | Confirmed: ledger, logs, cases | Statutory (VFD) | Each for what it holds; Chiuba holds the per-customer ledger | Founder | ledger RPCs | FG-03, FG-04; backup blocker | VQ-F11 |
| VM-16 | Complaints and appeals | Confirmed: support tickets, published promises | Statutory (VFD) under consumer regulations | VFD for banking complaints; Chiuba under contract and FCCPA (unverified) | Founder | Terms s.12 | FG-22, FG-32 | VQ-F12, CQ-F09 |
| VM-17 | Incident response (fraud, cyber, data) | Proposed | Statutory (VFD) | Data breach: Chiuba as controller; others unverified | Founder, no procedure | none located | No contacts or times | VQ-F13 |
| VM-18 | Data protection and retention | Confirmed: published policy | Statutory (VFD) | Each controller or processor role to be defined | Founder | Privacy Policy | FG-31; S7-L1; localisation | VQ-F11, CQ-F10 |
| VM-19 | Provider oversight and continuity | Chiuba must do this for its own vendors | VFD must oversee its reliance on Chiuba | Both | Founder | reconciliation, mirror check | No exit plan or external statement comparison | VQ-F14 |
| VM-20 | Threshold and sanctions-circular returns | Unknown | Statutory (VFD) | Unverified | Nobody | none | FG-28, FG-30 | VQ-F05, VQ-F07 |

## What Chiuba must keep sight of even if VFD performs a task

1. Which customers and payments VFD actually receives data about. Wallet-to-wallet transfers, group contributions, payouts and Emergency Fund movements happen on Chiuba's ledger.
2. That each handed-over alert or suspicion was received and acted on, with a reference, without exposing report status to customers or support.
3. Its own sanctions freeze and report duty (OB-12, OB-13), which is addressed to every person.
4. Its data protection duties (OB-23, OB-24).
5. Evidence of what it did and when, retained and reproducible.
6. Customer outcomes: no restriction without an owner, a reason, a route to review and a time limit.
