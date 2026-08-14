# Cross-Account / Collusion Intelligence (built 2026-08-13)

Additive evidence layer feeding `fraud.ts`'s previously-stub `enrichWithNetworkContext()`. Three concrete, bounded signals, all set-based SQL (not per-row loops — this same closure pass found N+1 loops in scheduled jobs become a real reliability problem at accumulated data scale):

- **`shared_device_cluster`** — ≥2 distinct users sharing a `devices.device_fingerprint`.
- **`reciprocal_transfer_pair`** — a pair of accounts transferring back and forth ≥3 times each direction within 30 days.
- **`fan_concentration`** — one account with ≥8 distinct transfer counterparties (fan-in or fan-out) within 7 days.

All three write to `cross_account_signals` only — never to `fraud_flags`/`aml_cases` directly, and `fraud.ts`'s existing severity/confidence/escalation logic is unmodified. This is evidence attached to investigator-facing metadata, not a second scoring or escalation path.

## Explicitly deferred (not built, and why)

**True multi-hop transaction-graph cycle detection** (A→B→C→A across 3+ accounts) was scoped out of this pass. The three signals above are real and useful but bounded — they don't detect a longer circular chain unless it happens to also produce a flagged pairwise reciprocal relationship somewhere in the chain. Building genuine graph-cycle detection (Tarjan's algorithm or similar over the transaction graph) is a materially larger, higher-risk piece of work than a bounded SQL aggregation, and risks exactly the kind of "invented fraud rule" this task was explicitly told to avoid without a real, validated pattern to build against. Revisit if/when real abuse patterns are observed that these three signals don't catch.

**Per-transaction `recipientReputation`/`deviceReputation`** in `enrichWithNetworkContext()` remain `null` — that function is only ever called with a `userId`, not a specific counterparty/device for the transaction under review. Populating them would mean inventing a fact the call site doesn't actually have.
