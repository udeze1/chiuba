# KYC Stage 2 — KYC package manifest and approval status (KYC-22; generated 2026-11-30)

**Approval status: NOT APPROVED. Nothing was staged, committed or pushed.** This is the exact candidate package. The other 1,0xx untracked files of the main tree (day reports, OW-84 and identity-named evidence of other workstreams, scripts, logs) are NOT in it.

## 0. Determinations
- **Genuinely required:** the four migration files; the OW-69 specification, plan and original test package; the Stage 2 code (`kycDecision.ts`, the two modified routes, the adapted onboarding test, the new admin test); the Stage 2 evidence; the KYC documents.
- **Obsolete or duplicated:** none of the pair. `ow69_kyc_atomic_tests.sh` (original, template-database based) is kept as history; `ow69_kyc_atomic_tests_current_baseline.sh` is the current-baseline variant (only the database selection differs). The Stage 1 and earlier audit documents overlap by design (history); statuses live only in the findings register.
- **Internal consistency:** the pair and the routes agree (RPC contract check: 7 parameters and 5 actions identical); the spec and plan describe the same four sites; the spec's line numbers refer to the 2026-11-18 code (the sites moved, content unchanged).
- **Secrets and customer data:** the eight original package files contain no token, key, email, phone number or 11-digit number (scanned); the Stage 2 files were authored without identifiers. No BVN, NIN, selfie or credential appears in any listed file.
- **Unrelated work:** none included. Excluded by name (other workstreams): `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/` OW-84, Day 18, Day 35 and Day 68 identity investigation files and the day-by-day closure reports.
- **Safe to preserve in version control:** yes, subject to your approval of this exact list.

## A. Migration pair (main tree `supabase/proposed`, untracked)
| File | SHA-256 | Bytes | Role |
|---|---|---|---|
| `supabase/proposed/20261118100000_kyc_atomic_decision.sql` | `b2533add8bc51f273cd68e4f1f73a70db98565ff245f4f873a639f33615cbc62` | 8268 | REQUIRED (function) |
| `supabase/proposed/20261118100000_kyc_atomic_decision.down.sql` | `a2d53dfae3203c2624a7f69ed0ae00fa690cd17e1fa6472afcbcbc4d58522d99` | 984 | REQUIRED (rollback) |
| `supabase/proposed/20261118100500_kyc_direct_write_lock.sql` | `7232f0554a20fde7836f7a9338b2ffc39c631e3992ccbd6f266f0ad63c7d2b49` | 1591 | REQUIRED (lock, later) |
| `supabase/proposed/20261118100500_kyc_direct_write_lock.down.sql` | `aa3a77cf932340357096d23d2409eb5140d35066ce1a62369630f58aef2e7169` | 554 | REQUIRED (rollback) |
| `docs/CHIUBA_KYC_STAGE2_KYC24_AND_DK13_INVESTIGATION.md` | `d61f659199dea021aff49f98a1b64fd026ec6aee798a5c336a9e7c9f7161490c` | 7334 | NEW (Stage 2 remaining gaps) |
| `docs/CHIUBA_KYC_STAGE2_ATOMIC_DECISION_IMPLEMENTATION_REVIEW.md` | `ddfda6476afba72af53a3a96b90be34830f3ed275ca1546030dc7dfcd043f257` | 5682 | NEW (Stage 2 remaining gaps) |
| `docs/CHIUBA_KYC_STAGE2_EVENT_UNIQUENESS_MIGRATION_REVIEW.md` | `e529c4b9e4feb98948a2ac2569cd3b48754ae6c8abdf66945e29d69b638b26aa` | 3745 | NEW (Stage 2 remaining gaps) |
| `docs/CHIUBA_KYC_STAGE2_HISTORICAL_REPAIR_AND_CONFLICT_REVIEW.md` | `28c1bf524eeb07db50dec92e066b4cf3c94926fe4bd8404214bea67eea1921c6` | 4489 | NEW (Stage 2 remaining gaps) |
| `docs/CHIUBA_KYC_STAGE2_MIGRATION_AND_INSTALLATION_INVENTORY.md` | `74c4d2c9887a80eec82ac0411df546ec8f0ada440a63960b7d4fad04e8d975b4` | 5228 | NEW (Stage 2 remaining gaps) |
| `docs/CHIUBA_KYC_STAGE2_TEST_AND_VERIFICATION_EVIDENCE.md` | `236574c290ac20f107313a40be9a9ca670fb5d438723bf3744e288bead2eadc8` | 3529 | NEW (Stage 2 remaining gaps) |
| `docs/CHIUBA_KYC_STAGE2_APPROVAL_AND_DECISION_REGISTER.md` | `cb731012aa7f41abf7b473ca49fed8fa5d404a557a953c535759e0e6049e8d5e` | 4702 | NEW (Stage 2 remaining gaps) |
| `docs/CHIUBA_KYC_STAGE2_FINAL_CLOSURE_ASSESSMENT.md` | `11abbf98b2195b039900c90720729079ec68aa14ab0d7899273e258cf8533736` | 3309 | NEW (Stage 2 remaining gaps) |
| `docs/CHIUBA_KYC_STAGE2_MIGRATION_CHRONOLOGY_RECONCILIATION.md` | `4599443c983183ad951662d4762d7f45e3908cbbca96c6bd88a85c168f43330d` | 3918 | NEW (Stage 2 final programme) |
| `docs/CHIUBA_KYC_STAGE2_DK13_IMPLEMENTATION_AND_TEST_EVIDENCE.md` | `33d759facea6e53738d609ce8f0df59dbc5da5ee20223faa02500291f6dbadf1` | 4423 | NEW (Stage 2 final programme) |
| `docs/CHIUBA_KYC_STAGE2_A6_SEVEN_KEEP_EXISTING_PLAN.md` | `c7072ed95bbdb176ae52fdcb4bec3d6800cc72973f77b069f25036efd15f93be` | 4404 | NEW (Stage 2 final programme) |
| `docs/CHIUBA_KYC_STAGE2_GIT_PRESERVATION_PACKAGE.md` | `3f7db27f180e8903a73357740d7dff1debe58dda3aa20f0a1a3f1b3b31bd847c` | 5676 | NEW (Stage 2 final programme) |
| `supabase/proposed/20261202100000_identity_event_once.sql` | `d65a75e71c5a4e506730137eec4926003a6413d9ad12504a1cfd838f93b8d9fc` | 1919 | NEW DRAFT (Stage 2, A-10; not installed) |
| `supabase/proposed/20261202100000_identity_event_once.down.sql` | `b8d2e9f3f517d62f4c8b5ec6c3c591a31f11a9068eb834874517319a24d171c7` | 178 | NEW DRAFT (rollback) |

## B. OW-69 package (main tree evidence, untracked)
| File | SHA-256 | Bytes | Role |
|---|---|---|---|
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/OW69_ROUTE_CHANGE_SPEC.md` | `a57b15f5d6e0cfb42a5c1bb610cae4c03b3fe71baf9b6a340aeff256b9531ab6` | 4268 | REQUIRED (spec) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/DAY8_KYC_ROUTE_INTEGRATION_PLAN_REVISED.md` | `12079ac6030e6ab08701e1b426dac08ccaf20dd95ab7e574ca8d37286533ee09` | 6648 | REQUIRED (plan, K1-K11) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests.sh` | `fcb974605f413da8a0ff261d3b0a9090882d2a2080208be846f42ead781c723b` | 12737 | HISTORY (original) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_result.txt` | `8ca4cce393ca07866380288130d5e7fd337ae8d0f98768943afcb0b7b087c616` | 4159 | HISTORY (45/45, 2026-11-18) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline.sh` | `2459065f4bddbc7452a4d2295efa659aa8ae279e1fc6223e91a861cb506ca075` | 13435 | NEW (Stage 2, final script) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline.v1_unscoped.sh` | `ff6e1ffc8b0dd2bc4b732938f29b17f8a903b2403b6318603095d413e2733517` | 12535 | HISTORY (first Stage 2 script) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline_result.txt` | `3d14a90eaacce5330167d0c29c0ab43e10934383b3f59421acc013b88482dcf7` | 4207 | NEW (Stage 2 final result: 45/45) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline_result_v1_44of45.txt` | `f1ff90700b01f955eb7b15dbaa524a952ab65fdea30c8b78bd27c0ed85620b91` | 4181 | HISTORY (first run) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline_result_v2_rerun_keys_collided_28of45.txt` | `6595ca11548adbc163f876ad6f0d16f7e7d4abb4077a50a145cf5d7b09f9ca87` | 4790 | HISTORY (re-run artefact) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline_result_v3_44of45_E3_key_reused.txt` | `65bafa10b9570ade3c904719151cb7cc3ea6f93e60439fa3e0be8478889cf4f2` | 4229 | HISTORY (re-run artefact) |
| `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow69_kyc_atomic_tests_current_baseline_result_v4_42of45_leftover_zz_slow_function.txt` | `a145ac0fb7be26e7c0cc84fb716cc023922088e1daf60522cb24af178f52b430` | 4307 | HISTORY (re-run artefact) |

## C. Stage 1 and Stage 2 test evidence
| File | SHA-256 | Bytes | Role |
|---|---|---|---|
| `docs/evidence/money_movement_closure/kyc_stage1/isolated_batch1.txt` | `7414f87cf3b8a8081b0e0a0a1541ad0fee72054699c5847e377a9984e0c7f21f` | 54 | Stage 1 isolated results |
| `docs/evidence/money_movement_closure/kyc_stage1/isolated_batch2.txt` | `5f0088196cd63b08fc00ad2bc517f4c79dbb448c8a5dacc77445a301ffacdd30` | 56 | Stage 1 isolated results |
| `docs/evidence/money_movement_closure/kyc_stage2/claim_identity_concurrency.txt` | `12cdafd515719d0033fc462864bf8312ade99bde16ecde5b8ccf7960cb2a7930` | 348 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/claim_identity_concurrency_rerun.txt` | `8fa8d436ad117058e8f7899477a30424cf39fd943d351b9e677f7dbcd4d77e51` | 491 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/event_migration_draft_test.txt` | `32753ce14c076d7854ad017683b02bc7f297dde7b9645c4e5ea294fe80ac7fd5` | 1576 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/event_uniqueness_experiment.txt` | `a2b4082b137e14761aa6730e9a8a5044587a0e3be9e93853a37a827e68c87561` | 1006 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_B1.txt` | `b34d34ea40bded7f9091c95e501610866f572a4974887e64810a632734581489` | 54 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_B2.txt` | `5f0088196cd63b08fc00ad2bc517f4c79dbb448c8a5dacc77445a301ffacdd30` | 56 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_B3_kyc_admin_decision.txt` | `68be417ab6d8e9ce10b872e24914c3d25f005973378d67f58bfee6cb7af261e6` | 54 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_B4.txt` | `a70b8dc58aa8b628f2a69a94a7c9145a3b599a2f534dfb9c4bfb23be5d98eba3` | 54 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_B5_referral.txt` | `786686fb692a06cb06660365ab941ce0cea1b25a9d0a5a40a9213c627c03ca8a` | 52 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_v2_B1.txt` | `496966976833fdcfd9a1a715db49c0ac6165d9a5bf25d4f67ddd0a0b71ca5682` | 56 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_v2_B2.txt` | `5f0088196cd63b08fc00ad2bc517f4c79dbb448c8a5dacc77445a301ffacdd30` | 56 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_v2_B3_kyc_admin_decision.txt` | `8c80b80a7f19b7adc112aebe9d7b28339ac4f5d38f6b689084461f046cb639e9` | 54 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/regression_v2_B4_B5.txt` | `5573c1fbb1a4ded6fbd1c59a50afe76d1e6b2d49be67596a13c777257e6a8124` | 54 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/rpc_contract_check.txt` | `1bf7196eac411797f13d78e4ca7047d2966dee06f19588af8e5e90ee9c86d345` | 903 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/stage2_code_changes.diff` | `c44912e2c8ce5753aa798ca2ddf5e0cfafe08071c5b695ced8d53f0a1f76ebc7` | 38210 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/stage2_code_changes.v1_c248941a.diff` | `c248941a565ceeedc8a4eb294697cd2e553ba64d3f168ceb0d42f8f4b80bf1fa` | 35953 | Stage 2 evidence |
| `docs/evidence/money_movement_closure/kyc_stage2/new_files/kycDecision.ts` | `42faf5984a23e9d2c92c0a5296416ac32ed52d7dfec122387a04c01b8cc440f1` | 13555 | copy of the new source file |
| `docs/evidence/money_movement_closure/kyc_stage2/new_files/kyc-admin-decision.isolated.test.ts` | `59ba914baff510149fa00f9c14a33221afec1a2c243cd80f63d683d60591997c` | 11067 | copy of the new test |

## D. Stage 2 code (integration worktree `integration/release-candidate-1` at 6c575f0, UNCOMMITTED working copies)
| File | SHA-256 | Bytes | Role |
|---|---|---|---|
| `backend/src/lib/kycDecision.ts` | `42faf5984a23e9d2c92c0a5296416ac32ed52d7dfec122387a04c01b8cc440f1` | 13555 | NEW |
| `backend/src/routes/auth.ts` | `e647dd0df10124610f1e93dee8688378c6473f72b98ed00f4c71a18742e4273a` | 85704 | MODIFIED (sites S1, S2; evidence, resume, once-only events) |
| `backend/src/routes/admin.ts` | `6d9e1e567e4bff378eb30892e504f26ed21d66ac9ae91723179bca9d36e6063d` | 186369 | MODIFIED (sites S3, S4) |
| `backend/tests/auth/onboarding-state.isolated.test.ts` | `5e2fe2db50e979a476da3f1756e3dff0980068ff709de2c7137f0633cd382677` | 41796 | MODIFIED (fake extended; 19 new tests, 50 in file) |
| `backend/tests/auth/kyc-admin-decision.isolated.test.ts` | `59ba914baff510149fa00f9c14a33221afec1a2c243cd80f63d683d60591997c` | 11067 | NEW (13 tests) |
| `backend/tests/isolation-manifest.json` | `26d67723c615640f8a48be535b4220e8fdb2617c6d6861b183a5c33896cc4012` | 24444 | MODIFIED (A-4: two isolated-suite entries) |
| `backend/src/lib/kycEligibility.ts` | `8c434a7222ef62773fac8ae28ebc9e6eba90731fe1fd913dfd00ab4424ac5659` | 2175 | NEW (D-K13) |
| `backend/src/lib/groupMigration.ts` | `69e2f56292b172ecfa4d478f163c0f45c4fbb0670524a7745fdbf267986507c8` | 47762 | MODIFIED (D-K13 gate in linkMember) |
| `backend/tests/migration/kyc-link-eligibility.isolated.test.ts` | `1a95b6c3ede98154e2433bd7f33a2d03073956a19a456dcf00ae20b6359a7e93` | 6455 | NEW (30 tests) |
| `backend/tests/migration/migration-integrity.isolated.test.ts` | `acb8fd75ce80ba7f53c9d3cfee1d07ba0eee05bf98f0f87ba3c5bf8ea9a47315` | 33898 | MODIFIED (fixture: kyc_profiles row) |
| `backend/tests/groupSavings/admission-limits.isolated.test.ts` | `3116e84d978d7a6c96069a642af8c56f6c186ac2c19f91df7c02a5da49631a9b` | 52437 | MODIFIED (fixture: kyc_profiles row) |
| `backend/tests/migration/checkpoint-lifecycle.test.ts` | `a4714f911aa3c301314b9aeca56a72c57a6aaf30c6db5ca7b352cbba5a9873c5` | 17281 | MODIFIED (live suite fixture; not run) |
| `backend/tests/migration/hardening.test.ts` | `ac3e97d1fee0ecb3f57d8f0d01e6c57d5594e0c6c3f8363995ae1e5f8c73ae1d` | 12277 | MODIFIED (live suite fixture; not run) |
| `backend/tests/migration/notifications.test.ts` | `970317e409e3facf5737e10bb98dab9733f84b83d6057110e2cc14d684d058ac` | 11426 | MODIFIED (live suite fixture; not run) |

The full patch (modified files) is `docs/evidence/money_movement_closure/kyc_stage2/stage2_code_changes.diff`.

## E. Documents
| File | SHA-256 | Bytes | Role |
|---|---|---|---|
| `docs/CHIUBA_KYC_ARCHITECTURE_AND_DATA_FLOW_AUDIT.md` | `b9fc2edd5d9779068c6095dfdb088a2ff8b58782fc8dcc4b7ab6e1d76268a6b6` | 9005 | KYC audit |
| `docs/CHIUBA_KYC_FOUNDER_DECISION_RECONCILIATION.md` | `46ed0bdb3de94c73c0db85949113c799208619e468c010d1f8020f6026ac5302` | 6093 | KYC audit |
| `docs/CHIUBA_KYC_ORIGINAL_WORKSTREAM_RECONCILIATION.md` | `1cbbd1a610dd546f735c0657eed6ece6e98e9b35ad47e9e8c11410d8ef66fedd` | 10012 | KYC audit |
| `docs/CHIUBA_KYC_PRODUCTION_READINESS_REPORT.md` | `638c5d0a09a0831eec7b98db797b5e5059b06489e50a6cd94c32a59362888cd5` | 8841 | KYC audit |
| `docs/CHIUBA_KYC_PROVIDER_AND_REGULATORY_READINESS_AUDIT.md` | `edae3baf9b8da69ac0a6da738d2451d7481fcc7642a849bc3b0f10ac795fbfa1` | 6895 | KYC audit |
| `docs/CHIUBA_KYC_REMEDIATION_AND_EXECUTION_PLAN.md` | `526ed0a25e1dee1298669c203ffbebf7acd140879ac1636aba82985f654e23aa` | 8759 | KYC audit |
| `docs/CHIUBA_KYC_SECURITY_PRIVACY_AND_DATA_INTEGRITY_AUDIT.md` | `ada90b5b94cae5cac278a770ed78d96e9a97ca859b4b2930f1ff30efd957dc14` | 8256 | KYC audit |
| `docs/CHIUBA_KYC_STAGE1_ARCHITECTURE_BASELINE.md` | `2835368def27a66644558457d90a534067d3b525892b3f2441fce60cf167ce18` | 8997 | Stage 1 |
| `docs/CHIUBA_KYC_STAGE1_DOCUMENTATION_RECONCILIATION.md` | `b1ff8f9bf0f6960f2f7ebc0f0657583296a2625ef55a9dd1ef48ad792bf25032` | 6533 | Stage 1 |
| `docs/CHIUBA_KYC_STAGE1_FINDINGS_REGISTER.md` | `9eeb2852170e598d9b2eecb3c5ea5a0f213cd1fbaad02f3ada470b4f9e1d1bd7` | 17935 | Stage 1 |
| `docs/CHIUBA_KYC_STAGE1_FOUNDER_DECISIONS_REGISTER.md` | `4f1aa80342cf6173b993081aa1ff4921730c4e132f458ed04c6888eb9301c891` | 4500 | Stage 1 |
| `docs/CHIUBA_KYC_STAGE1_IMPLEMENTATION_AND_MIGRATION_INVENTORY.md` | `a99c49de920dfb599fdc2446dc2170e3ad6f841eb2e2c4822f429ed443d8b13f` | 5912 | Stage 1 |
| `docs/CHIUBA_KYC_STAGE1_REPORT.md` | `57eb53ba15e8a26626414ac5dd41b291228bce4491ee89c65315101b5712715d` | 6763 | Stage 1 |
| `docs/CHIUBA_KYC_STAGE1_REQUIREMENTS_MATRIX.md` | `1d2403c5fe2b930b3a6c88e3e229089a0b48ff40c7dd26a4c994aa9d507125c1` | 5065 | Stage 1 |
| `docs/CHIUBA_KYC_STAGE2_COMPLETION_REPORT.md` | `dac0de8cddb778e07d45a2462b75d52329c51941f543212feffde3a7143239ea` | 9907 | Stage 2 |
| `docs/CHIUBA_KYC_STAGE2_FI013_RESOLUTION_EVIDENCE.md` | `9aa7f4dc599d8ce03d7872be82e1f231564e500dec3dd3cb1e970c9b4c53d13c` | 7659 | Stage 2 |
| `docs/CHIUBA_KYC_STAGE2_FI026_EVENT_AND_REFERRAL_INTEGRITY_EVIDENCE.md` | `d8ffa357bd49da8095db9d609a940178797fd1ee8758bd28557d2920dc3b728d` | 5208 | Stage 2 |
| `docs/CHIUBA_KYC_STAGE2_FOUNDER_DECISIONS_AND_EXTERNAL_BLOCKERS.md` | `bf0af453ace8b0c311a0c0b26bb7ae83c073b9d46cf30c72cdf6446580a0b850` | 1759 | Stage 2 |
| `docs/CHIUBA_KYC_STAGE2_IDENTITY_UNIQUENESS_AND_CONFLICT_REPORT.md` | `7a078d52c80c28a01e6057d885fc39d1743bfdf7958859bb343220c55b5df52a` | 3837 | Stage 2 |
| `docs/CHIUBA_KYC_STAGE2_IMPLEMENTATION_REPORT.md` | `dc78857fc46815f471b98e5abbea496d15fda4ae25b6221ddf0a63d46f56eb58` | 6274 | Stage 2 |
| `docs/CHIUBA_KYC_STAGE2_MIGRATION_READINESS_AND_APPROVAL_REGISTER.md` | `11ae5b7c0c519a6e47e70b63490f55cee052e665a45d3f797c6b8d16ce7b6860` | 6483 | Stage 2 |
| `docs/CHIUBA_KYC_STAGE2_OW69_IMPLEMENTATION_AND_VERIFICATION_EVIDENCE.md` | `b8e9f362aeb83f2a3792a2b2285eed3eeba4804e71c1d64def3914d4241e51c0` | 6219 | Stage 2 |
| `docs/CHIUBA_KYC_STAGE2_REPAIR_AND_APPROVAL_PLANS.md` | `7655b0cb5f39df842e8712f7b2784cff27a1a6489a6e0d8331672cdb86a758ed` | 9213 | Stage 2 |
| `docs/CHIUBA_KYC_TEST_EVIDENCE_AND_GAP_REGISTER.md` | `86c7df1351ced77eaa2fa80dab288897535183c36d2e3c1f0625058a375d6781` | 4862 | KYC audit |

## F. Proposed approval statement (NOT given)
"I approve committing exactly the files listed in docs/CHIUBA_KYC_STAGE2_PACKAGE_MANIFEST_AND_APPROVAL_STATUS.md, with the SHA-256 values shown, to a new local branch kyc/stage-2 created from integration/release-candidate-1 (migration pair and evidence copied under supabase/proposed and docs/evidence at the same relative paths), as ONE commit, with no other file staged. No push, no merge, no deployment, no database change."

## G. Not in the package (listed so nothing is included by accident)
`tests/isolation-manifest.json` (needs a one-line change, A-4, separate approval); `backend/.env`; every other untracked file of the main tree.
