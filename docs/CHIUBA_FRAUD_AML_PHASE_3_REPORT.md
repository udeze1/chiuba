# CHiUBA: Fraud and AML Phase 3 Completion Report

3 December 2026. Design, research and documentation only. Implementation authority: not granted. Not legal advice; no compliance or production-readiness claim.

## 1. Delivered

| Output | Where |
|---|---|
| Phase 2 closure record | Phase 2 report section 13; founder register (appended) |
| Data localisation assessment | `CHIUBA_FRAUD_AML_DATA_LOCALISATION_ASSESSMENT.md` |
| Instant-payment gap matrix | `CHIUBA_FRAUD_AML_INSTANT_PAYMENTS_GAP.md` |
| Sanctions assessment, counsel briefing, VFD questions (unsent) | `CHIUBA_FRAUD_AML_SANCTIONS_AND_COUNSEL_BRIEFING.md` |
| FG-26 to FG-32 reconciliation and decision schedule | `CHIUBA_FRAUD_AML_FG26_32_AND_DECISIONS.md` |
| Control architecture; mapping FG-01..33; authority, evidence and failure matrices; roadmap; blocking decisions | `CHIUBA_FRAUD_AML_CONTROL_ARCHITECTURE.md` |
| Obligations addendum | end of `CHIUBA_FRAUD_AML_OBLIGATIONS_REGISTER.md` |

## 2. Summary

21 controls, each linked to a finding, risk or obligation; one case and evidence store, one restriction register enforced by the existing Rule Engine; four authority classes; sanctions treated separately from fraud; failure behaviour chosen per control; solo-operator limits stated.

## 3. Unresolved questions

Chiuba's legal classification; VFD allocation; official localisation FAQ; sanctions mechanics for a non-licensed company; reporting clock and filer; instant-payment interpretation; DPO fact; compliance officer requirement; record retention.

## 4. Newly identified

- FG-33: never-bound accounts pass bound-device money checks.
- Pre-transaction list review is a direct duty for all persons (S3 reg 13(1)), stronger than the Phase 2 labelling.
- Warning an owner of frozen funds is an offence for anyone (S3 reg 19(3)).
- A press-reported CBN FAQ puts backups, logs and recovery copies within localisation (unconfirmed).
- A single founder has no cover: deadlines with a legal clock cannot be guaranteed.

## 5. Corrections to earlier framing

The Phase 2 summary presented localisation as urgent in 29 days. No production environment exists, so it is mainly a launch gate; it is immediate only if real payment data is already held offshore, which is unverified. OB-15's screening-point label is updated by addendum.

## 6. Before implementation can begin

1. Explicit implementation authority, stage by stage.
2. Release-line execution authority (the backend baseline is uncommitted work in a separate worktree).
3. Stage 1 decisions: FAD-02 and FAD-15.
4. For restriction work: FAD-03, 05, 06, 07, 09, P3-D1, and written impact analyses for frozen areas.
5. FAD-13 so counsel and VFD questions can go out.
6. Preservation of the new documents.

## 7. Limitations

No new database queries, tests, device runs or provider calls. Code statements rest on targeted reading and searches. The official localisation FAQ and the proliferation-financing guidelines were not read (the CBN site was intermittently unreachable). The AML Regulations 2022 copy is a scan hosted by a bank. Review deadlines in the design are proposals, not law, unless marked LAW or CIRCULAR. Documents are uncommitted and not in any preservation package.

## 8. Recommended next steps

1. Decide FAD-13; send merged questions after review.
2. Decide FAD-02, 15, 10, 05, 06, 07, 03 and P3-D1.
3. Keep real customer data out of the EU project; confirm none is there.
4. Preserve these documents.
5. Then authorise Stage 1 only.

## Update, 3 December 2026 (later the same day)
Three founder-approved priority fixes were worked on (FG-34, FG-33, FAD-02). Phase 3 remains **OPEN**. Current status: `CHIUBA_FRAUD_AML_PHASE_3_PRIORITY_AND_READINESS_REPORT.md`; decisions: the founder register. The sections above are left as delivered.

## Update, 3 December 2026: security verification and integration review
Phase 3 remains **OPEN**. See `CHIUBA_FRAUD_AML_SECURITY_VERIFICATION_AND_INTEGRATION_REVIEW.md`: new findings FG-37 and FG-38; the trusted-phone rule awaits a founder decision and is not recorded as approved.

## Update, 3 December 2026: account security and release readiness
Phase 3 remains **OPEN**. See `CHIUBA_FRAUD_AML_ACCOUNT_SECURITY_AND_RELEASE_READINESS_REVIEW.md`; proposed (unapplied) patches and migration files are in `fraud_aml_proposals/`. The recovery approval policy is recorded in the founder register.
