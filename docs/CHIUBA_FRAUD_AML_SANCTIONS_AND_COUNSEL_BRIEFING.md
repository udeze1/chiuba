# CHiUBA: Targeted Financial Sanctions Assessment, Counsel Briefing and VFD Questions

3 December 2026. Priority assessment 3. **Drafts only: nothing has been sent to anyone.** Not legal advice.
Sources: S3 Targeted Financial Sanctions (Terrorism) Regulations 2022 (signed copy); S4 CBN Guidance on TFS, December 2022; S5 CBN circular CMD/FCS/PUB/CIR/002/011, 24 June 2026; S2 Terrorism Act 2022. Links are in the obligations register. The proliferation-financing guidelines were not read in full.

## 1. Who owes what

| Obligation | Basis | Chiuba direct | VFD | Coordination needed |
|---|---|---|---|---|
| Review UN and Nigeria lists **before any transaction, service or relationship** | S3 reg 13(1), all persons | **Yes** | Yes | Which party screens which movement |
| Freeze without delay (not later than 24h) and without prior notice | S3 reg 12(1)(a); S4 4.3 | **Yes** | Yes | Chiuba ledger and VFD account |
| Do not make funds or services available | S3 reg 16, 18 | **Yes** | Yes | Same |
| Report freezes and attempts to the Sanctions Committee within 24h | S3 reg 12(1)(b) | **Yes** | Yes | Avoid gaps and conflicting reports |
| STR to NFIU on matches / funds held | S3 reg 12(1)(d), 13(3), 17 | Wording reaches all persons; mechanics unconfirmed | Yes | Filing route |
| Report violations of the prohibition | S3 reg 19(2) | **Yes** | Yes | |
| No warning or disclosure | S3 reg 19(3) | **Yes** | Yes | Customer messages and support |
| Potential match: suspend, report to NSC, await response | S4 4.2.4 (FIs) | Unconfirmed | Yes | Who queries NSC |
| Quarterly TFS returns to CBN | S4 4.8.3 (FIs) | Unconfirmed | Yes | |
| Specific designation circulars (48h response, nil returns, lookback) | S5 (banks, PSBs, OFIs) | Unconfirmed | Yes | VFD may need Chiuba data |
| Policies, training, records of all TFS actions | S4 4.9, 5.0 (FIs) | Unconfirmed; keep records regardless | Yes | |

Good-faith freezing is protected from damages claims (S3 reg 12(2)).

## 2. Procedure as read (target design; not implemented)

**Screening result: clear.** Record list version, time, subject, matcher version.

**Possible match.** (1) Compare all identifiers with customer knowledge. (2) If clearly not the listed person: false positive, continue, keep the evidence (S4 4.2.3). (3) If it cannot be resolved: **suspend the transaction, report to the NSC, keep it suspended until a response** (S4 4.2.4; whether this binds Chiuba directly is open, but acting otherwise risks making funds available, so design to suspend). NSC may be queried with documents and Chiuba's assessment.

**Confirmed match (all key identifiers).** Existing customer: freeze all funds and assets, without prior notice, within 24h; stop services. Prospective customer: reject, check for beneficial-owner links, report. Within 24h report to the Sanctions Committee, including attempts; file STR to NFIU immediately; record funds held (reg 17(1): up to five years before designation).

**Protecting the money while undecided.** Funds stay recorded to their owner (reg 12(4)); nothing is debited, moved, netted, forfeited or fee-charged by Chiuba; ledger entries are never edited; the freeze is a separate record that blocks movement. "Deal with" includes use, alteration, movement or access (reg 17(4)). Later credits owed to a frozen account go to a designated account forming part of frozen funds and are reported to NFIU (S4 4.6; S3 reg 17(2)); with no suitable account, inform the Attorney-General (reg 22(3)). Use of frozen funds needs NSC written approval (S3 reg 20; S4 4.7).

**Release authority.**

| Situation | Who can lift |
|---|---|
| False positive decided before any freeze | The screening institution, with recorded evidence |
| Potential match reported to NSC | On NSC response |
| Frozen in error (name similarity or other) | Person applies to NSC; decision within 15 working days; NSC directs unfreezing (reg 23) |
| Designation under UNSCR 1267 | UN Sanctions Committee approval (reg 12(6)) |
| Designation under UNSCR 1373 / Nigeria list | Nigeria Sanctions Committee authorisation while designated (reg 12(7)) |
| Court freezing order | The court |

No founder, support agent or system may lift a confirmed freeze on their own judgement.

**Timelines.** Freeze: immediately, at most 24h. NSC report: 24h. STR: immediately / 24h. Terrorism STR: 24h (S2 s.84). S5-type circulars: as stated in each. Quarterly returns: FIs.

**Reporting routes.** NFIU via goAML (registration status open); the NSC Secretariat is reached through addresses and forms in S3 and at nigsac.gov.ng; CBN address as given in each circular. Confirm exact channels before relying on them.

**What to tell the customer.** Nothing that discloses a report or a coming freeze. S4 also says an institution may advise a customer who believes they were mistakenly frozen to contact the NSC. How to reconcile the two is a counsel question.

## 3. Current Chiuba state

Mock-era screening only; onboarding plus a 30-day batch of 50; no recipient or pre-transaction screening; a match sets identity risk and a hold; no freeze record, report clock, NSC report, quarterly return, lookback or release procedure; support can see sanctions flag type (FG-12, 18, 23, 24, 28). Development shows 32 restricted accounts with matches and no case.

## 4. Counsel briefing

**Facts.** ChiUBA Digital Services Limited (per published Terms) runs a mobile wallet and rotational group savings. Customer money is held at VFD Microfinance Bank; Chiuba keeps the per-customer ledger and controls app actions. No CBN licence is evidenced; no signed VFD allocation was available. Development database is in Ireland; no production exists. The founder works alone.

**Questions** (consolidated from CQ-F01 to CQ-F12; merge with the KYC counsel list before sending):
1. Classification: "financial institution" under MLPPA s.30 or TPPA, or within CBN purview? Registration, NFIU enrolment or licence needed? Does group savings need its own?
2. Sanctions: confirm direct duties under S3 regs 12-19 for a non-licensed company; exact steps when VFD holds the money; does S4 (potential match, returns) or S5 bind us; effect of the OFAC element.
3. Sanctions messaging: what may be said under reg 19(3), MLPPA s.19 and NDPA s.37(3); may we point a customer to the NSC.
4. Reporting: who files STRs, terrorism STRs, threshold reports; when the 24-hour clock starts (MLPPA s.7 versus NFIU December 2024 guideline); does MLPPA s.11 apply to us.
5. Compliance ownership: is a compliance officer mandatory; may a sole founder act in the interim; what independence cannot be waived.
6. Restrictions: legal basis, duration, notice and review for non-sanctions holds; consumer remedies; which complaint deadlines bind.
7. Localisation: are we a "participant facilitating payments"; status of the reported FAQ; development data.
8. Records: retention clock for AML, sanctions and biometric records; conflict with erasure and account deletion.
9. Instant payments: is our app within PSP/DIR/PUB/CIR/001/001; cumulative or per transaction; contributions and repayments as outflow.
10. Data protection: controller of major importance; DPO requirement; may a founder be DPO; correcting our published statement.
11. Group savings: product permissibility and our liability for member default or organiser fraud.
12. Cyber incident reporting duties and times.

## 5. VFD questions (VQ-F01 to VQ-F15 stand; sanctions additions)

- VQ-F16: Do you freeze the virtual account on our confirmed match, and do you accept our potential-match suspension? Who reports to the NSC, and what reference do we get?
- VQ-F17: How are credits to a frozen or suspended account handled?
- VQ-F18: Which list source and update time do you use; may we rely on it, on what contract terms?
- VQ-F19: Did you request any Chiuba lookback for the 24 June 2026 designations, and how will future ones work?
- VQ-F20: Can an inbound credit to a new account be limited in its first 24 hours at your side?
- VQ-F21: Where must Chiuba payment data reside, and what evidence do you need before 1 January 2027 or launch?
