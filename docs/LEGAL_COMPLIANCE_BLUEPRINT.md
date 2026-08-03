# Legal & Regulatory Compliance Blueprint

**This is a research and planning document, not a legal document itself.** It exists to
establish the real regulatory foundation before a single word of the Privacy Policy,
Terms of Service, Community Guidelines, Group Savings Terms, or Consumer Rights
framework gets drafted. Per the brief this was commissioned under: *do not draft the
policies yet* — this document is the audit, the gap analysis, the outline, and the
pre-launch checklist. Drafting is the next, separate phase, gated on the action items
in Section 5 that require a licensed Nigerian lawyer, not an AI research pass.

**How this was produced:** four independent research passes (Nigeria Data Protection
Act 2023 + NDPC; CBN consumer protection/payments/wallet regulation + BOFIA; FCCPC +
cybersecurity/fraud + AML/KYC; ROSCA legal status + competitor + international
practices), each instructed to cite real sources and flag anything it couldn't verify
rather than invent it — then synthesized and cross-referenced against CHiUBA's actual,
real architecture (not a generic fintech template) by reviewing the frozen-baseline
descriptions in `CLAUDE.md` and the existing gaps already tracked in
`docs/KNOWN_TECHNICAL_DEBT.md`.

**A load-bearing caveat, stated once here so it doesn't need repeating on every line
below:** several primary regulatory PDFs (CBN, FCCPC, the Act's own Gazette text)
resisted automated extraction (scanned images, blocked fetches) during this research.
Every finding below is sourced from multiple independent secondary sources (law-firm
client alerts, regulatory-news outlets, official guidance-notice summaries) that were
cross-checked against each other. Where sources agreed, confidence is marked high.
Where they conflicted or only one source existed, it's flagged explicitly in Section 1
and again inline. **No section number, fine amount, or day-count in this document
should be pasted into a filed legal document without a licensed Nigerian
lawyer confirming it against the primary Gazette/circular text first.** That
confirmation pass is item one of the Section 5 checklist, not an afterthought.

---

## 1. Research Report

### 1.1 Nigeria Data Protection Act 2023 (NDPA) + NDPC

- **Applicability**: NDPA applies to any person/organization domiciled, resident, or
  operating in Nigeria that processes personal data of a data subject in Nigeria —
  CHiUBA is squarely in scope as both a controller and (for some flows) a processor.
- **"Sensitive personal data" is a narrower legal category than it sounds** — genetic
  data, biometric identification data, race/ethnicity, religion, health, sex life,
  political opinion, trade union membership. BVN/NIN numbers and transaction history
  are *not* automatically "sensitive personal data" in the legal sense (only the
  fingerprint-biometric component of BVN enrolment would be) — they're ordinary
  personal data handled with heightened *practical* care. Don't conflate "sensitive to
  us commercially" with "sensitive personal data" as NDPA defines it; overstating this
  miscategorizes CHiUBA's own compliance obligations.
- **CHiUBA will almost certainly be a "Data Controller of Major Importance" (DCPMI)**
  — the NDPC's Feb 2024 Guidance Notice sets this trigger at more than 200 data
  subjects processed within any 6-month period, *or* operating in a named high-risk
  sector that explicitly includes finance. CHiUBA meets both independently and almost
  immediately. This is not a borderline call — treat DCPMI status as certain, not
  aspirational.
- **Lawful bases (6 recognized)**: consent, contract necessity, legal obligation,
  vital interest, public interest, legitimate interest. Consent must be freely given,
  specific, informed, unambiguous, via affirmative action — pre-ticked boxes and
  silence/inactivity are explicitly invalid, and **the burden of proving valid consent
  sits with CHiUBA, not the user.** KYC/AML verification and core money-movement
  processing should be grounded in *contract necessity + legal obligation*, not
  consent alone (consent is revocable; you can't run a wallet on a basis a user can
  pull out from under you). Marketing and any profiling beyond what's strictly needed
  to run the product should run on separate, specific, opt-in consent that's as easy
  to withdraw as it was to give.
- **Data subject rights, including the one most people miss**: access, rectification,
  erasure, restriction, portability, objection — *and* a right **not to be subject to
  a decision based solely on automated processing (including profiling) that produces
  legal or similarly significant effects**, with a mandatory human-intervention path,
  a right to express a view, and a right to contest. **This lands directly on CHiUBA's
  Trust Score, Behaviour Score, Group Health score, and Risk/Fraud Engine** — all of
  which make automated decisions with real consequences (blocked payouts, restricted
  group eligibility, account flags). Before collecting data, the Act also requires
  proactive disclosure of the existence, logic, and consequences of such automated
  decision-making. This is the single most operationally important NDPA finding for
  CHiUBA specifically — see Section 2.9.
- **DPO, registration, audit**: DPOs are mandatory only for DCPMIs (internal or
  outsourced is fine). DCPMIs must register with NDPC (a ~6-month window from
  commencement or from becoming a DCPMI), complete an initial compliance audit within
  15 months of registration, then file annual Compliance Audit Returns due **31
  March**. DPOs themselves face an Annual Credential Assessment.
- **Breach notification**: NDPC within **72 hours** of becoming aware of a breach
  likely to risk rights/freedoms; affected data subjects "without undue delay" for
  high-risk breaches (fraud, identity theft, sensitive-data exposure) — a
  higher/narrower bar than the NDPC-notification trigger.
- **Cross-border transfer — genuinely urgent, not just background law**: Section 41
  restricts transfers outside Nigeria to jurisdictions/mechanisms offering "adequate
  protection," with Section 43 fallback conditions (consent, contract necessity,
  vital/public interest, legal claims). Layered on top: **CBN Circular
  PSS/DIR/PUB/CIR/001/004 (15 June 2026)** mandates that Nigerian payment transaction
  data be stored and managed *inside* Nigeria, citing NDPA, with a **compliance
  deadline of 1 January 2027**. It names deposit money banks, microfinance banks,
  mobile money operators, switches, PTSPs, super-agents, and "all other licensed
  payment operators." **Whether this reaches CHiUBA directly (processing the same
  transaction data as VFD's technology partner) or only VFD as the licensed entity is
  genuinely unresolved from public sources.** This is the single highest-priority open
  item in this whole report given the fixed, approaching deadline — see Section 5.
- **Retention/minimization**: purpose limitation, data minimization, storage
  limitation are named statutory principles (Section 24), not just good practice.
  NDPC audits expect concrete retention periods per data category, not "as long as
  necessary" language.
- **Children**: aligned to the Child Rights Act's under-18 definition; explicit
  parental/guardian consent required for a child's data, with age-verification
  mechanisms. A separate provision (Section 31(5)) creating a possible 13+ carve-out
  for "information society services" is flagged by multiple independent legal
  commentators as a genuinely unsettled drafting ambiguity in the Act itself — not
  something CHiUBA should build a product pathway around. Treat 18 as the firm line.
- **DPIA**: the General Application and Implementation Directive (GAID) 2025
  (effective 19 Sep 2025) requires Data Protection Impact Assessments for high-risk
  processing, **explicitly naming digital financial services** as a listed high-risk
  category, alongside profiling and automated decision-making — meaning CHiUBA needs
  a formal DPIA covering both the wallet/transaction flows *and*, doubly so, the
  Trust/Behaviour/Risk/Fraud scoring engines. Timeline: 4 months for new high-risk
  processing after GAID took effect, 6 months for pre-existing processing to come into
  compliance — both windows have almost certainly already passed for a system this
  age, so this reads as **already overdue**, not a future task.
- **Penalties and real precedent**: DCPMI penalty is the greater of ₦10,000,000 or 2%
  of prior-year gross revenue (well-corroborated). **NDPC fined Fidelity Bank
  ₦555.8 million in 2024** for processing without informed consent, non-transparent
  in-app cookie/tracking practices, and non-compliant third-party data processors —
  the single most directly-on-point precedent found in this research, and a clean
  template for what *not* to do on consent transparency and sub-processor diligence.
  NDPC was also reported to have 400+ open cases against digital lending apps for
  unauthorized device-data access (contacts/photos/SMS/location) — a direct warning
  against permission scope creep in a Nigerian fintech app generally.
- **BVN/NIN status**: designated Critical National Information Infrastructure (CNII)
  under a 2024 Presidential Order — an additional protection layer on top of NDPA
  itself.

### 1.2 CBN — Consumer Protection, Payments/Wallet Regulation, BOFIA

- **CBN Consumer Protection Framework (2016) + Regulations (2019)**: binds "all
  institutions under CBN's regulatory purview" — on its face this is VFD Microfinance
  Bank, not CHiUBA directly, since CHiUBA holds no CBN license. Substance: fair
  treatment, disclosure/transparency (a "Key Fact Statement" pattern for credit-like
  products — borrower details, purpose, amount, drawdown conditions, recovery
  process), plain-English/durable-medium formatting requirements (10pt minimum font
  cited), non-misleading and APR-annualized advertising, and a complaints-handling
  regime. **A "Revised Consumer Protection Regulations 2.0" has been in exposure-draft
  status since Feb 2024** — every source found through this research still describes
  it as a draft, not a finalized regulation; its current status needs a direct check
  before citing it as binding law.
- **Complaint-resolution timelines are genuinely unreconciled across sources** — one
  set of figures says 2-week/30-day resolution with 90-day CPD-escalation ceiling;
  another says 24-hour acknowledgment with per-week penalty accrual (₦500,000/week)
  for non-resolution. These may describe different stages of the same pipeline, or one
  may be stale. **Do not hardcode a specific day-count into any CHiUBA document
  without primary-source confirmation** — commit instead to CHiUBA's own internally
  achievable SLA (the existing Customer Support System's SLA engine is the right
  source of truth for a number CHiUBA can actually promise and keep).
- **No dedicated CBN license category exists for CHiUBA's exact structural model** — a
  technology platform sitting on a licensed MFB's rails, holding no funds and issuing
  no e-money itself. This is a genuine, acknowledged regulatory grey zone, not unique
  to CHiUBA (several other Nigerian group-savings-digitizing fintechs sit in the same
  space). A December 2025 Senate bill (BOFIA amendment, Sen. Abiru) explicitly targets
  this gap — proposing power for CBN to designate large non-bank fintechs as
  systemically important, plus a national ownership-traceability registry and
  data-sovereignty rules. **Not yet law** — a forward-looking risk to monitor, not an
  immediate compliance requirement.
- **Fund safeguarding (via the CBN Mobile Money Framework, reissued 2021)**: pooled
  customer float must sit in accounts held at a Deposit Money Bank/MFB, segregated
  from the operator's own funds, insured to NDIC coverage, non-interest-bearing, no
  right of set-off, no lending/investing of the float, daily reconciliation, weekly
  CBN returns. **This maps directly and favorably onto CHiUBA's already-built
  architecture** — the frozen Wallet & Ledger baseline already holds all money at VFD
  with an immutable, auditable ledger and no CHiUBA-side custody. The legal documents
  should describe this accurately and, per the competitor research in 1.4, *prominently*
  rather than as buried boilerplate.
- **NDIC coverage**: MFB depositor coverage was raised to **₦2,000,000 per
  depositor** (from ₦200,000) — confirm this figure directly with VFD/NDIC before
  publication, since it has moved before. Any "your money is safe" language in
  CHiUBA's marketing or Terms must be scoped to what this coverage actually
  guarantees, not stated as an unconditional promise — this is a direct instance of
  CLAUDE.md's own "no unclear balances" non-negotiable.
- **KYC tier limits reported inconsistently across sources and have moved over time**
  (general bank tiered-KYC figures differ from the Mobile Money Framework's own tier
  table in at least two independent secondary summaries). **Do not hardcode specific
  Naira limits into any legal document** — pull current figures from VFD directly at
  drafting time, and treat them as a live variable, not a fixed fact.
- **BOFIA 2020**: Section 57(1) bars unlicensed "specialised banking"/Other Financial
  Institution business. One source (moderate confidence) reads Section 131 as
  bringing *digital/electronic* deposit-taking within the definition of "banking
  business" — reinforcing that CHiUBA must never describe itself, anywhere in its
  legal documents or marketing, as holding or safeguarding deposits. That
  characterization must always attribute custody to VFD by name.
- **No CBN circular specifically addresses digitized Ajo/Esusu/group-savings
  products** — a genuine regulatory gap shared with other Nigerian players in this
  space (AjoCard, Thrifto, Riby, LibertyPay), not a CHiUBA-specific exposure. CBN's
  own 2005 Microfinance Policy explicitly named Esusu/Alajo as informal activity the
  MFB licensing framework was historically meant to bring under supervision —
  reinforcing (by regulatory-history analogy, not a direct current rule) that
  CHiUBA's VFD partnership is the right structural posture, not an optional
  enhancement.
- **Emergency Fund debt mechanism vs. moneylending law**: Nigerian moneylending
  regulation is state-level (research covered Lagos State's law as the reference
  point; **Enugu State's own equivalent law was not researched and needs a direct
  check given CHiUBA's actual launch state**). The statutory trigger is lending "at
  interest" or "in consideration of a larger sum being repaid." CHiUBA's Emergency
  Fund charges no interest and tracks a dollar-for-dollar repayment obligation, funded
  by other group members' own contributions rather than CHiUBA's capital — reasoned
  (not confirmed) to sit outside the moneylender trigger, and structurally closer to
  mutual risk-pooling among group members than third-party lending. **This reasoning
  is not a legal conclusion** — see the FCCPC DEON question below, which is the more
  pressing version of this same question.

### 1.3 FCCPC + Cybersecurity/Fraud + AML/KYC

- **FCCPA 2018 applies broadly to any consumer-facing business, not just lenders** —
  confirmed applicable to CHiUBA regardless of how the Emergency Fund/lending question
  resolves. Core obligations: plain-language disclosure ("ordinary consumer with
  average literacy"), price/fee transparency in Naira, prohibition on false/misleading
  representations, prohibition on unfair/unconscionable contract terms, right to
  redress, right to safe/quality service, right to complain to the supplier, a sector
  regulator, or FCCPC directly.
- **FCCPC has confirmed concurrent jurisdiction over financial institutions**, per
  Federal High Court rulings reported in Feb/April 2025 (exact case citations not
  independently confirmed — flagged for lawyer verification) — a court found no
  provision in BOFIA/the CBN Act exclusively assigns consumer-complaint jurisdiction
  to CBN. This means FCCPC is a real, independently relevant regulator for CHiUBA's
  own conduct, not merely a backstop behind CBN/VFD.
- **The single most important unresolved legal question in this entire research
  pass**: the **FCCPC Digital, Electronic, Online, or Non-Traditional Consumer
  Lending Regulations ("DEON"), effective 21 July 2025**, apply to "every lender or
  provider of monetary value... in the lending value chain" — worded broadly enough
  (it explicitly reaches even airtime/data/cashback/barter-based credit
  arrangements) that whether CHiUBA's **Emergency Fund debt mechanism** specifically
  falls within its scope is a genuine, unresolved open question. DEON is barely a
  year old with no interpretive guidance yet addressing anything like an internal
  group-savings shortfall-cover mechanism. If it applies: registration, plain-English
  rate/fee/term disclosure, 24–48 hour internal complaint resolution, annual returns
  by 31 March, 48-hour record-production-on-request, 5-year record retention, and
  fines of ₦50–100 million or 1% of annual turnover for breaches. **This directly
  touches the Emergency Fund Debt Attribution & Recovery feature you froze under
  `v1-freeze-emergency-fund-debt`** — resolving this is Section 5's top priority
  action item, ahead of drafting the Group Savings Terms.
- **Cybercrimes (Prohibition, Prevention, etc.) Act 2015, amended 2024**: mandatory
  cyber-incident reporting to sectoral CERTs (a 72-hour figure appears specific to the
  2024 amendment, though older sources cite 24 hours/7 days from the original 2015
  text — genuinely unreconciled, needs primary-text confirmation); criminal offenses
  for phishing (up to 3 years/₦1,000,000), card fraud, and (as broadened by the 2024
  amendment) identity theft/impersonation across all sectors, not just financial
  institutions (up to 5 years/₦7,000,000); 2-year mandatory data retention; an
  amendment provision expressly tying compliance back to NDPA 2023. A 0.5%
  cybersecurity levy on specified electronic transactions exists but its
  implementation status has been publicly contentious and revised at least once —
  needs a current check, not an assumed-live figure. **No statutory requirement to
  disclose security posture to users** (only to regulators) — any such disclosure in
  CHiUBA's documents is a voluntary trust-building choice, not a legal mandate.
- **CBN Risk-Based Cybersecurity Framework for Other Financial Institutions**
  (effective 1 Jan 2023) applies directly to VFD as an MFB/OFI — requiring a CISO
  (can be outsourced/part-time for smaller institutions), quarterly board reporting,
  24-hour incident reporting to CBN, and — importantly — **third-party risk
  management obligations with contractual audit rights over VFD's third parties**.
  CHiUBA is very likely the "third party" this reaches in practice, meaning CHiUBA
  should expect (or already have, and should confirm) security-posture reporting/audit
  obligations *to VFD* flowing from VFD's own regulatory duty, independent of any
  direct CBN-CHiUBA relationship.
- **AML/CFT**: Money Laundering (Prevention and Prohibition) Act 2022 sets the
  statutory KYC/CDD floor. Suspicious Transaction Report timing to the NFIU is
  reported inconsistently across sources ("7 days" vs. "immediately upon detection"
  vs. "24 hours for terrorism-related" per NFIU's Dec 2024 guidelines) — needs
  reconciliation before citing a specific figure. A Cash Transaction Report threshold
  around ₦5,000,000 was found but not independently verified. Standard, well-grounded
  disclosure language for CHiUBA's documents regardless of the exact timelines:
  CHiUBA may request additional verification at any time; may report suspicious
  activity to authorities without notifying the user; may freeze, restrict, or delay a
  transaction/account pending investigation where legally required or reasonably
  suspected of fraud/money laundering.
- **Fraud/chargeback liability is the least codified area found** — no single
  consolidated Nigerian regulation sets chargeback timelines the way card-network
  rules typically do. CBN is reportedly working through Authorized Push Payment fraud
  liability allocation (a 72-hour reporting window and conditional reimbursement
  eligibility were described) but **this reads as directional policy work, not a
  finalized binding circular** — should not be presented as settled law. The
  practical implication: CHiUBA should set its *own* fraud-reporting window and
  dispute process in its Terms (consistent with the existing Rule Engine's
  manual-review-hold mechanic) rather than purport to restate a Nigerian regulatory
  standard that doesn't clearly exist yet in citable form.
- **Regulator escalation set for CHiUBA's documents**: FCCPC (general consumer
  complaints — phone/email/online portal), CBN Consumer Protection Department
  (financial-institution-specific, practically reached via VFD as the licensed
  entity), NDPC (data-protection-specific complaints, after the DPO has had a
  reasonable chance to resolve).

### 1.4 ROSCA Legal Status in Nigeria + Competitor & International Practices

- **Ajo/Esusu has no dedicated statutory framework** — it sits between informal
  community practice and the Cooperative Societies Act 2004, which governs
  member-owned, state-registered cooperatives and does *not* apply to a for-profit,
  shareholder-owned platform like CHiUBA. Notably, **there is currently no Nigerian
  legal pathway for "digital cooperatives"** at all — a recognized gap, with advocacy
  underway for legislative reform. This confirms CHiUBA's existing posture (banking
  rails via a licensed MFB, not cooperative registration) is the correct one, not a
  shortcut around a path it should have taken instead.
- **The December 2023 CBN/NIBSS crackdown** directed banks to stop treating
  unlicensed switches/PSSPs/super-agents as capable of holding customer deposits via
  NIP transfers — establishing that unlicensed fund-pooling is an active enforcement
  target in Nigeria right now. CHiUBA sits on the correct side of this line precisely
  because pool/Emergency Fund balances live in VFD-held accounts, not anywhere CHiUBA
  itself controls outside that relationship — but this is exactly why that structural
  fact needs to be stated clearly and prominently in the legal documents, not
  implied.
- **SEC's Collective Investment Scheme definition requires a portfolio, professional
  investment management, and proportional risk/return sharing** — CHiUBA's group
  savings (fixed contributions, pre-agreed rotation, no investment portfolio, no
  yield or variable return) is reasoned to fall outside this definition, though **no
  direct SEC statement confirming or excluding ROSCA-style products was found either
  way**. Given SEC's current aggressive enforcement posture against unregistered
  investment schemes (79 named Ponzi-adjacent platforms, fines to ₦20 million and up
  to 10 years imprisonment under ISA 2025 — the distinguishing feature SEC targets is
  *promised/variable investment returns*), the Group Savings Terms should
  affirmatively and explicitly state the product is not an investment scheme and pays
  no interest, yield, or return — both because it's true and as defensive positioning.
- **Every serious, currently-operating Nigerian fintech pairs the "informal savings
  culture" product framing with a hard, named, verifiable license underneath** —
  Moniepoint/OPay/Kuda/PalmPay were all upgraded to National MFB licenses in January
  2026 (₦5 billion minimum capital); Cowrywise is SEC-licensed as a digital fund/
  portfolio manager; Carbon holds both an MFB license and a Finance Company license
  and runs an explicitly-named digital Esusu product ("Carbon Circles"); PiggyVest
  pairs its own acquired MFB license with a supplementary cooperative registration;
  AjoCard operates under a CBN MFB license with NDIC-insured deposits. **None of them
  rely on brand trust or informal-savings framing alone as their legal basis for
  holding money.** This directly validates naming VFD prominently, not as buried
  boilerplate, and reinforces that CHiUBA's structure is the industry-standard
  approach, not an outlier.
- **Nigerian mobile-money dormancy is a well-documented, widespread problem**
  (commentary describes roughly 3 in 5 accounts as inactive, often driven by
  aggressive signup incentives that didn't convert to sustained use) — this both
  validates the need for a clear, fair dormancy policy and suggests CHiUBA should be
  deliberate about not over-incentivizing signups it can't sustain engagement for.
  Specific competitor dormant-account *fee* policies could not be independently
  verified (most direct ToS fetches were blocked) — treat as a gap, not a finding.
- **International structural references, used as scaffolding, not as controlling
  law**: NDPA's own named principles (lawfulness/fairness/transparency, purpose
  limitation, data minimization, storage limitation, accuracy, integrity/
  confidentiality, accountability) are already close to GDPR's Article 5 — cite NDPA
  sections directly, not GDPR, since NDPA is the actual controlling statute. The World
  Bank's 2017 "Good Practices for Financial Consumer Protection" and CGAP's
  Responsible Digital Finance Ecosystem framework (stability/appropriateness, choice,
  meets-purpose, voice, fair treatment, safety/security) give a defensible outline for
  the Consumer Rights framework specifically. Standard fintech Terms-of-Service clause
  types confirmed across general legal literature: acceptable use/prohibited
  activities, suspension/closure with notice, dormant-account handling, refund/
  chargeback policy, limitation of liability (commonly capped to recent fees paid),
  indemnification (often surviving closure), dispute resolution, force majeure (with a
  mitigation duty, not a blanket excuse), intellectual property, governing law, and
  notice-of-changes requirements. Sanctions-screening disclosure did **not** surface
  as standard public-facing ToS boilerplate in the literature reviewed — it reads more
  like an internal AML-policy item than a customer-facing clause; flagged as
  uncertain rather than assumed necessary.
- **No standalone fintech "Community Guidelines" document was found as a precedent to
  learn from** — most competitors, including the group-savings-adjacent PiggyVest and
  Cowrywise, appear to fold conduct rules into their general Terms rather than
  publish a distinct document. This is a genuine differentiation opportunity for
  CHiUBA, consistent with the "digitize trust, not just transactions" brand
  philosophy, rather than a template to copy — the structure proposed in Section 3
  below is a synthesis from general platform-guidelines patterns plus CHiUBA's actual
  group mechanics, not a discovered external standard.

---

## 2. Gap Analysis — CHiUBA's Real Architecture vs. Regulatory Expectations

Organized by the feature list given in the brief. Each entry lists what the law
above requires, and — where I have direct knowledge from `CLAUDE.md`'s frozen
baseline or `docs/KNOWN_TECHNICAL_DEBT.md` — an honest read of where CHiUBA's actual
current system already meets it, and where it doesn't yet.

### 2.1 Wallet
- **Required**: clear non-bank disclosure with VFD named as custodian; accurate,
  currently-confirmed NDIC coverage figure; KYC-tier disclosure sourced live from VFD,
  not hardcoded; fee transparency; dormancy policy.
- **Already aligned**: money never sits outside VFD's licensed rails; the ledger is
  immutable and auditable — exactly the "no direct balance manipulation" posture the
  regulatory research independently validates as the safe structural model.
- **Gap to verify**: does the actual BVN/NIN onboarding flow capture NDPA-standard
  consent (specific, informed, affirmative, not bundled into a blanket "I agree to
  Terms" checkbox) as its own distinguishable step? This needs a direct product
  check, not an assumption either way.

### 2.2 Daily Money (send/receive/pay)
- **Required**: fee transparency, transaction confirmation, a disclosed dispute/
  reversal window for failed or erroneous transactions.
- **Already aligned**: the frozen Transaction Engine already has a `reversal`
  transaction type and real-time notifications for money movement.
- **Gap**: the *disclosed, user-facing* dispute-window and process needs to exist as
  actual Terms language mapped to what the reversal mechanism can actually do —
  don't promise a process the product can't execute.

### 2.3 Group Savings
- **Required**: explicit "not an investment, no yield" statement; VFD-custody
  disclosure; rotation/payout mechanics; missed-contribution and removal consequences
  described accurately, including edge cases.
- **Direct, honest gap**: `docs/KNOWN_TECHNICAL_DEBT.md` already documents that
  automatic member removal has zero role-awareness — removing a defaulting *leader*
  can leave a group with no leader at all, with no auto-succession. Under FCCPA's
  prohibition on false/misleading representations, the Group Savings Terms cannot
  describe group continuity as seamless if this gap is still live at launch. **Either
  close the product gap or the document must disclose the limitation honestly** — this
  is a real decision point for you, not something the document alone can paper over.

### 2.4 Emergency Fund
- **Required**: careful legal characterization (member-funded mutual risk pool, not
  "CHiUBA lending you money") pending the DEON question in Section 1.3; explicit
  no-interest statement; debt-attribution and repayment mechanics disclosed in full.
- **Direct gap, already frozen as a feature**: this is the single item in this whole
  blueprint that most needs resolution *before* drafting, because the underlying
  feature is already shipped and frozen under `v1-freeze-emergency-fund-debt`. If a
  lawyer determines DEON applies, real product changes (registration, disclosure
  flows, complaint-resolution timing) may be needed — which under your own freeze
  policy requires your explicit authorization and a written impact analysis before any
  code changes, exactly the process the freeze itself established.

### 2.5 Automatic Contributions / Payouts
- **Required**: explicit, specific, revocable authorization for recurring debits;
  disclosure that payout ranking is Trust/Behaviour-driven (an NDPA §37 automated
  decision).
- **Gap to verify**: does the current contribution-authorization flow capture a
  distinct, specific consent for recurring debits, separate from general Terms
  acceptance? Worth a direct product check.

### 2.6 Utilities (bills/airtime/data)
- **Required**: provider-failure disclaimer (CHiUBA facilitates, doesn't control
  DISCOs/telcos); refund/reversal process for failed payments.
- **Direct, real gap**: `docs/KNOWN_TECHNICAL_DEBT.md` already records that
  refund/chargeback money-movement architecture doesn't exist — resolving a
  chargeback case today only updates a support ticket status; no money actually
  moves. **Any legal document promising refund rights for failed payments would be
  overclaiming against FCCPA's anti-misleading-representation rule** until this is
  either built or the documents describe the real (manual, ticket-based) process
  honestly instead of implying an automated one.

### 2.7 Referrals
- **Required**: clear reward terms, anti-abuse rules, and — given the current
  SEC/FCCPC enforcement climate against pyramid-adjacent schemes — an explicit
  statement that referral rewards are not investment returns.
- **No known architectural gap found**; primarily a drafting-clarity item.

### 2.8 Trust Score / Behaviour Score / Group Health
- **Required (the biggest legal lift in this whole blueprint)**: NDPA §37 demands
  advance disclosure of the existence, general logic, and consequences of this
  automated scoring, *plus* a genuine human-review/appeal path — not a support
  ticket that just re-confirms the algorithm's output — *plus*, per GAID 2025, a
  formal DPIA specifically covering these scoring systems (a requirement that reads
  as already overdue given the DPIA compliance windows have likely already passed).
- **Gap to verify**: does the existing Customer Support System (Layer 17, with its
  priority scoring and fraud auto-escalation) provide a real, distinguishable
  human-override path specifically for a Trust/Risk-driven block, or does it route
  every complaint through the same generic ticket flow? This is both a legal
  requirement and a product design question worth resolving together, not
  sequentially.

### 2.9 Notifications
- **Required**: essential/transactional notifications can run on contract-necessity
  (no separate consent needed); marketing notifications need separable, specific,
  easily-revocable opt-in consent.
- **Gap to verify**: does the real Notification Preferences system (built as part of
  the frozen Profile & Settings pass) actually separate these two categories with
  independent toggles, or is it a single on/off switch? If the latter, that's a real
  gap against NDPA §35's "withdraw as easily as given" standard.

### 2.10 Risk Engine / Fraud Engine
- **Required**: same NDPA §37 disclosure obligation as Trust/Behaviour scoring
  (`enforceRules()` is explicitly the platform's sole allow/block decision point);
  standard AML disclosure language for holds/freezes without prior notice.
- **Direct, honest gap**: `docs/KNOWN_TECHNICAL_DEBT.md` already records that no
  cross-account/coordinated-default (collusion) detection exists anywhere in the
  system. **Marketing or Terms language must not imply a fraud-detection capability
  broader than what's actually built** — this is a concrete instance of the general
  "don't overclaim" principle running through this whole analysis.

### 2.11 Analytics
- **Required**: a Privacy Policy statement of what aggregated/internal analytics data
  is used for, and an explicit statement on whether it is ever shared externally.
- **Already aligned**: Analytics (Layer 15) is architecturally a read-only observer,
  never a second system of record, and — per the frozen baseline — doesn't appear to
  feed any external sharing today. The Policy should still say this explicitly rather
  than leave it implied, since NDPA's transparency principle expects it stated, not
  inferred.

---

## 3. Clause-by-Clause Outline (per document — outline only, not drafted text)

### 3.1 Privacy Policy
1. Who we are — controller identity, DPO contact details
2. What data we collect — categorized (identity/KYC, financial/transaction,
   device/technical, behavioral/usage, group/social)
3. Why we collect it — lawful basis stated per category, not as one blanket
   justification
4. Automated decision-making — Trust/Behaviour/Risk/Fraud engines: what they are,
   general logic, consequences, and the right to human review and to contest
5. How we share data — VFD as banking partner (named), any processors/
   sub-processors, regulators when legally required (NFIU, CBN, NDPC, law
   enforcement)
6. Cross-border transfer — where data is actually hosted, what safeguard is relied
   on, and a plain note on the CBN data-localization circular's status as it applies
   to CHiUBA
7. Data retention — concrete periods per data category
8. Your rights — access, rectification, erasure, restriction, portability,
   objection, consent withdrawal, contesting automated decisions, and how to
   exercise each
9. Security — general commitments (not implementation detail)
10. Breach notification commitment
11. Children's data — 18+ policy stated plainly
12. Cookies/tracking, if applicable to any web surface
13. Changes to this policy — versioning and notice
14. Contact us — DPO contact, NDPC escalation path

### 3.2 Terms of Service
1. Who we are — CHiUBA as a technology platform, not a bank; relationship to VFD
   stated up front, not buried
2. Eligibility — age (18+), KYC requirements, geographic scope (Enugu/Nigeria at
   launch)
3. Account registration and identity verification (BVN/NIN, KYC tiers)
4. Description of services — Wallet, Daily Money, Utilities, Referrals (Group
   Savings cross-referenced to its own document, not duplicated here)
5. Fees and charges — reference to a maintained fee schedule; right to change with
   notice
6. User obligations — accurate information, credential security, lawful use
7. Prohibited/acceptable use — cross-referencing Community Guidelines for social/
   group-specific conduct
8. Automated decision-making / Risk-Fraud Engine — contractual right for CHiUBA to
   restrict/block/delay per its risk rules, cross-referenced to the Privacy Policy's
   fuller disclosure
9. Dormant accounts — inactivity policy, notice before any fee or closure
10. Suspension and termination — grounds, notice, fund-return process, both
    user-initiated and platform-initiated
11. Fraud and unauthorized-transaction reporting — window and process, set as
    CHiUBA's own standard given no settled external regulatory timeline exists
12. AML/KYC disclosures — verification requests, STR reporting without notice,
    freeze/hold pending investigation
13. Sanctions screening disclosure
14. Limitation of liability — scoped, not unconscionable (FCCPA §127 constraint)
15. Indemnification
16. Intellectual property
17. Dispute resolution — a real decision point (see Section 4) between a
    consumer-friendly escalation path and a formal arbitration clause
18. Governing law and jurisdiction — Nigeria
19. Force majeure — with a mitigation duty, not a blanket excuse
20. Changes to Terms — notice requirement
21. Regulatory complaint escalation — FCCPC and CBN CPD (via VFD), named with
    contact details
22. Severability, entire agreement, miscellaneous

### 3.3 Group Savings Terms (separate document)
1. What Group Savings is — digitized rotating savings; explicit "not an investment,
   no yield or return" statement
2. CHiUBA's role — platform/technology facilitator; VFD holds the pool account;
   CHiUBA is not a party to the members' own social/financial agreement beyond
   operating the platform
3. Group formation, membership, and eligibility — Trust-band and KYC-tier gating
4. Contribution schedule and amount — explicit, specific, revocable recurring-debit
   authorization
5. Payout schedule and ranking — disclosed as a Trust/Behaviour-driven automated
   decision; early-payout eligibility criteria
6. Missed contributions — detection, consequences, Emergency Fund cover mechanics
7. Emergency Fund — what it is (framed per the legal characterization Section 5
   resolves), debt attribution, repayment mechanics (automatic deduction or
   voluntary), Trust/Behaviour/Group Health consequences, explicit no-interest
   statement
8. Member removal — grounds, process, consequences, and an honest statement of what
   happens if the removed member is the group's leader
9. Leadership — role, transfer process, removal
10. Group dissolution — process and fund distribution
11. Cross-group eligibility effects of outstanding Emergency Fund debt
12. Member-to-member disputes — escalation into the Support system; CHiUBA's role
    is platform operator, not arbiter of social disputes beyond fraud enforcement
13. Risks specific to group savings — default risk, Emergency Fund depletion risk
    under multiple simultaneous defaults, and how (or whether) pooled group/Emergency
    Fund balances are covered by deposit insurance distinctly from an individual
    wallet balance (confirm with VFD/NDIC — do not assume parity)

### 3.4 Community Guidelines
1. Purpose and scope — group/social conduct, referral conduct, user-to-user
   interaction generally
2. Respectful conduct — no harassment, no doxxing, no coercion or pressure tactics
   around unpaid contributions
3. Honesty and integrity — no fraud, no fake identities, no gaming the Trust/
   Behaviour system, no coordinated abuse
4. Group leader responsibilities and conduct standards
5. Default vs. fraud — stated as the genuinely distinct consequences they are in
   CHiUBA's real system (default → Emergency Fund/debt-recovery mechanics; fraud →
   Trust penalty, Support escalation, possible law-enforcement referral)
6. Referral program conduct — no fake referrals, no self-referral abuse
7. How to report another user
8. Enforcement — warnings, Trust penalties, removal, suspension, law-enforcement
   referral for fraud
9. Appeals

### 3.5 Consumer Rights Framework (plain-language companion document)
1. Your right to clear information before you act — fees, terms, risks, no hidden
   charges
2. Your right to fair treatment
3. Your right to control your data — NDPA rights, restated in plain language
4. Your right to understand automated decisions that affect you — a plain-language
   Trust/Risk Engine explainer and how to contest a decision
5. Your right to complain and be heard — internal Support commitment plus FCCPC/CBN
   CPD/NDPC escalation paths and contact details
6. Your right to your money — the VFD-custody relationship explained plainly, with
   the current, confirmed NDIC coverage figure
7. Your right to leave — account closure, data deletion, group exit
8. What CHiUBA promises never to do — no hidden fees, no silent transaction
   failures, no unauthorized data sale, directly drawing from CLAUDE.md's own §13
   Non-Negotiables, which is an authentic, already-agreed source for this section
   rather than invented language

---

## 4. Recommended Document Structure

- **Consumer Rights Framework** functions as the plain-language front door —
  optional in the strict legal sense, but a real differentiation opportunity
  consistent with the "digitize trust, not just transactions" brand principle. It
  links into, but doesn't replace, the detailed documents.
- **Terms of Service** is the master platform agreement, covering Wallet, Daily
  Money, Utilities, and Referrals directly, and **explicitly incorporating by
  reference** the Group Savings Terms and Community Guidelines as sub-agreements —
  so a user who never joins a group is never forced to read Group Savings-specific
  terms, but a user who does join one is bound by both.
- **Group Savings Terms** only takes effect once a user joins a group — a
  supplemental agreement layered on top of the ToS, not a replacement for it.
- **Community Guidelines** applies platform-wide but is most load-bearing in
  group/social contexts — also incorporated by reference into the ToS.
- **Privacy Policy** stands alone and applies everywhere, cross-referenced from all
  the other documents wherever data practices come up — critically, the automated-
  decision-making disclosure (Trust/Behaviour/Risk/Fraud) must say the **same thing**
  in the Privacy Policy, the Terms of Service, and the Group Savings Terms; any
  drift between them is itself a transparency problem.
- **Versioning**: every document should carry an effective date and version number,
  with an accessible changelog. This isn't just good practice — it directly supports
  NDPA's transparency principle, FCCPA's "clear information" requirement, and
  CHiUBA's own audit-readiness ethos (CLAUDE.md §14) applied to its legal documents,
  not just its ledger.

---

## 5. Pre-Launch Compliance Checklist

### Legal/regulatory actions (require a licensed Nigerian lawyer — not resolvable by
further research alone)

- [ ] Verify every NDPA section number, CBN regulation citation, and fine/day-count
      figure in this document against primary Gazette/circular text before any of it
      is pasted into a public-facing legal document.
- [ ] **Top priority**: determine whether the Emergency Fund debt mechanism falls
      within the FCCPC's 2025 DEON Regulations' definition of consumer lending. This
      directly affects the frozen `v1-freeze-emergency-fund-debt` feature and must be
      resolved before the Group Savings Terms are drafted, not after.
      Resolve before drafting Group Savings Terms.
- [ ] Determine whether the CBN data-localization circular (deadline **1 January
      2027**) applies to CHiUBA directly or only to VFD as the licensed entity — raise
      this with VFD and/or Nigerian regulatory counsel given the fixed deadline.
- [ ] Confirm with VFD which party is the CBN Consumer Protection Department-facing
      point of contact for banking-related complaint escalation, and get it in
      writing if not already documented in the commercial agreement.
- [ ] Confirm with VFD how (or whether) its OFI Cybersecurity Framework third-party
      risk-management obligations — audit rights, security standards — currently
      apply to CHiUBA, and formalize if not already covered.
- [ ] Confirm the current, live NDIC MFB deposit-insurance coverage figure directly
      with VFD/NDIC, and confirm whether pooled Group/Emergency Fund balances are
      covered the same way an individual wallet balance is — do not assume parity.
- [ ] Check Enugu State's specific moneylending-law framework (this research covered
      Lagos State's law only as the reference point) given CHiUBA's actual launch
      state.
- [ ] Confirm whether CHiUBA's specific technical/commercial relationship with VFD
      requires CHiUBA to independently hold any CBN license (PSSP, Super-Agent, or
      similar) on top of the banking partnership.
- [ ] Appoint a Data Protection Officer (internal or outsourced) and register CHiUBA
      as a Data Controller of Major Importance with NDPC — treat this as due now, not
      pending some future threshold, since CHiUBA will cross it almost immediately.
- [ ] Commission a formal Data Protection Impact Assessment covering the
      wallet/transaction flows and, specifically, the Trust/Behaviour/Risk/Fraud
      scoring systems — the compliance windows for this likely already passed.
- [ ] Establish an internal breach-response runbook built around the 72-hour NDPC/
      CERT reporting clocks.

### Product/engineering gaps to close — or to honestly disclose instead of closing
(each cross-references an item already tracked in `docs/KNOWN_TECHNICAL_DEBT.md`
or a real product question this research surfaced)

- [ ] Verify the BVN/NIN onboarding flow captures NDPA-standard consent as its own
      distinguishable step, not bundled into blanket Terms acceptance.
- [ ] Verify (or build) a genuine human-review/appeal path for Trust/Risk-Engine-
      driven blocks — a real requirement under NDPA §37, not just good UX.
- [ ] Verify the Notification Preferences system actually separates essential/
      transactional notifications from marketing notifications with independent,
      easily-revocable controls.
- [ ] **Decide**: either close the leaderless-group succession gap (`docs/
      KNOWN_TECHNICAL_DEBT.md`) before launch, or ensure the Group Savings Terms
      disclose the limitation honestly rather than imply seamless continuity — this
      is your call to make, not something the document can resolve on its own.
- [ ] Ensure no Terms or marketing language overclaims fraud-detection capability
      beyond what's built — cross-account collusion detection explicitly does not
      exist today.
- [ ] Define and implement concrete data retention periods per data category (KYC
      documents, device data, marketing data, support tickets) rather than leaving
      retention as an undefined "as long as necessary."
- [ ] Resolve the same overclaim risk for refunds specifically: refund/chargeback
      money-movement architecture doesn't exist yet (`docs/KNOWN_TECHNICAL_DEBT.md`)
      — either build real money movement into chargeback resolution before launch, or
      make sure the Terms describe the actual manual/ticket-based process instead of
      implying an automated refund right.
- [ ] Confirm a dormant-account policy (notice period, any applicable fee) is
      actually implemented in the product/scheduler before it's promised in a legal
      document.
- [ ] Confirm session/device revocation exists before promising users control over
      "active sessions" in the Consumer Rights framework — `docs/
      KNOWN_TECHNICAL_DEBT.md` records this doesn't exist yet; either build it or
      don't promise it.

**Drafting the actual documents is the next phase, gated on the legal items above —
especially the DEON and data-localization questions — being resolved first, not
drafted around with a hedge.**
