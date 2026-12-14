# Inclura intelligent advertising for 750,000–1,000,000 in-feed adverts

Status: architecture plus isolated projection primitives. The new helper and tests are not wired into live campaign lifecycle or feed delivery; no migration, index deployment, or production behavior is enabled.

## Product objective

Engineer the advertising platform to hold and distribute 750,000 to 1,000,000 individual sponsored advertisements inside organic feed posts. This is an in-feed advert inventory/placement-volume target—not a count of advertiser accounts and not an assumption that there must be 750,000 to 1,000,000 separate campaigns. A campaign may contain one or more approved advert creatives; load tests must state both campaign count and individual advert-unit count. Keep the feed responsive, preserve every advertiser's purchased deliverables, and put member wellbeing first.

Capacity claims must be backed by repeatable load tests. A campaign count alone is not a throughput or concurrency guarantee.

## Non-negotiable compatibility invariants

- Do not change authentication, sign-up, session persistence, account recovery, dashboards, or Firebase Auth configuration.
- Do not change translation resources, language selection/persistence, locale loading, or Arabic RTL behavior.
- Do not change accessibility preferences or eligibility. Accessibility changes presentation, never ad eligibility.
- Do not change SOS, trusted contacts, ordinary post loading, story behavior, or feed navigation.
- Do not change Flutterwave credentials, USD package prices, checkout, payment verification, receipts, or campaign activation rules.
- Do not reduce, throttle, or silently cap a paid campaign's contracted deliverables to protect Inclura infrastructure.
- Keep the existing feed API response shape compatible until a separately reviewed migration is approved.
- No production rollout, Firestore migration, index deployment, Render configuration change, or secret change as part of this foundation.

## Findings in the current main branch

- The IFSE feed endpoint now has a bounded maximum of ten sponsored campaigns per response; the feed UI spaces placements across organic posts and does not fabricate inventory when fewer eligible campaigns exist.
- It queries approved campaigns with active start/end times and a composite Firestore index.
- It stores a per-member campaign cursor and scans at most 10 batches of 20 candidates per request.
- It has a compatibility fallback to an approved-campaign query if the active composite index is unavailable. This fallback is bounded per request but is not a scalable long-term operating mode.
- Candidate order is primarily schedule order; fairness hashing is applied only to the small candidate set found during that scan. This does not prove equitable exposure across the complete 750k–1m in-feed advert inventory.
- Paid fixed-price campaign events use 32 metric shards and idempotent event documents. This is a useful base, but concurrency, throughput, and cost at target scale have not been load-tested.
- The frontend requests sponsored ads on mount, focus/visibility changes, and a 60-second interval. Members can switch sponsored posts off or back on; the server enforces that preference and stops accepting impression/click events while opted out. Individual hide and report controls remain available. The organic feed continues when sponsored delivery is unavailable.

## Target architecture

### 1. Campaign lifecycle projection

Keep the advertiser's canonical campaign document as the source of truth. Maintain a separate, denormalized delivery projection for campaigns that are approved, paid where required, within schedule, and otherwise eligible.

Projection writes must be idempotent and versioned. Approval, payment confirmation, schedule changes, pause, moderation, expiry, and deletion must update or remove the projection through trusted server-side paths. A stale projection must never override canonical payment, moderation, or schedule state.

### 2. Partitioned candidate discovery

Partition delivery projections by bounded dimensions such as geography/targeting class and deterministic shard. Use explicit composite indexes and keyset cursors. Each feed request queries only a small number of relevant partitions and a bounded page; it must never read the full campaign collection or walk hundreds of thousands of records.

Partition keys and index definitions must be validated against real targeting rules and Firestore query constraints before implementation. Avoid unbounded fan-out across all partitions.

### 3. Pacing, fairness, and frequency control

Use a server-maintained pacing/priority signal based on remaining contracted delivery, time remaining, eligible audience size, and campaign schedule. Use deterministic rotation within priority bands so campaigns do not starve. Never use a member's sensitive traits to target ads.

Apply per-member frequency controls and campaign-level pacing. Frequency controls are a user-experience guardrail and must not silently reduce contracted total delivery; campaigns need sufficient eligible audience and schedule or an explicit advertiser-facing delivery warning/reconciliation process.

### 4. Event pipeline and measurement

Keep impression and click events idempotent. Separate event acceptance from aggregation so feed serving does not wait on expensive aggregate reads. Use durable, retryable processing and sharded aggregates. Define an impression precisely (visible threshold and dwell rule) and reject client-forged or duplicate events where practical.

Do not use a quota lease or internal infrastructure ceiling to reject a valid paid delivery event. Any billing or pacing limits must come from the advertiser's accepted booking terms.

### 5. User wellbeing and trust

- Keep sponsored content clearly labelled.
- Provide hide/report controls and meaningful ad relevance feedback.
- Use conservative frequency caps and avoid repetitive campaigns.
- Offer optional screen-time summaries, break reminders, and quiet-period controls without guilt, punishment, or loss of access.
- Do not optimize solely for raw time-on-platform, clicks, or compulsive engagement.
- Evaluate helpful interactions, user control, reports, satisfaction, and advertiser outcomes alongside technical metrics.
- Do not use accessibility settings, language, health information, disability inferences, or other sensitive traits for ad eligibility or targeting.

### 6. Resilience and cost controls

Use bounded queries, caching only where invalidation is safe, backpressure for asynchronous aggregation, retry limits, dead-letter/reconciliation paths, and observability. Graceful degradation must preserve ordinary posts when sponsored delivery is unavailable. Do not add a new Render service or external paid dependency without a separate cost and operations review.

## Member and advertiser rights

### Member controls
- Sponsored posts are allowed by default but are optional: each member can turn all sponsored posts off or allow them again at any time.
- Members can hide an individual sponsored post and report a misleading, harmful, suspicious, irrelevant, or repetitive advert.
- Turning sponsored posts off affects only sponsored placements; it does not affect account access, ordinary posts, creator reach, accessibility, or the member's ability to use Inclura.
- A member's preference is enforced by the IFSE feed API, not merely by hiding cards in the browser. While opted out, the API returns no sponsored placements and does not accept impression/click events for that member.
- Accessibility settings and sensitive personal traits must never be used to determine whether a member is eligible to receive an advert.

### Advertiser access and protections
- There is no arbitrary per-advertiser campaign-count ceiling in the campaign submission rules. Any verified, active advertiser may submit campaigns, subject to platform safety, content review, package rules, and payment verification.
- Submission remains review-first: content review and clearance precede payment; IFSE independently verifies the exact payment; final approval and activation follow verification. The purchased package duration begins only after confirmed payment.
- Advertisers can see their own campaign status, payment state, package details, verified receipt, and delivery metrics. They can edit their own pending or rejected submissions within the permitted fields.
- Advertisers are not promised a specific number of placements or guaranteed impressions merely by submitting or paying. Delivery depends on campaign eligibility, audience fit, user preferences, schedule, and available inventory. Inclura must report delivery transparently and must not silently claim undelivered placements as delivered.
- Moderation decisions should provide a clear reason and a route to request review; advertiser protections must not bypass moderation, fraud checks, payment verification, or legal/safety requirements.

### Placement policy
- The backend returns no more than ten sponsored campaigns per feed response. Ten is a ceiling, not a quota that must be filled.
- The current feed page contains fifteen organic posts. The placement cadence distributes available sponsored cards through that page, targeting roughly nine to ten positions when sufficient eligible inventory exists; fewer are shown when fewer campaigns qualify.
- Fair rotation should favor advertiser diversity and prevent one advertiser from monopolizing the page. Per-member hiding and opt-out preferences are applied before delivery.
- The ten-ad limit is a product placement rule, not evidence that the complete 750k–1m inventory has been deployed or that every advertiser will receive ten impressions per page.

## Required implementation phases

1. **Baseline and contracts:** inventory canonical campaign fields, approval/payment transitions, targeting semantics, Firestore indexes/rules, current API consumers, and advertiser deliverables. Capture baseline p50/p95/p99 latency and Firestore read/write cost.
2. **Projection and index design:** implement a versioned delivery projection and idempotent lifecycle synchronization behind a disabled feature flag. Add emulator tests for every lifecycle transition and stale/out-of-order events.
3. **Candidate service:** add partition-aware keyset queries and bounded selection. Prove no full-collection fallback, no duplicate starvation, targeting correctness, and backward-compatible response behavior.
4. **Pacing and fairness:** add delivery pacing and frequency controls with tests proving paid deliverables are not silently capped or lost.
5. **Event pipeline:** test duplicate, concurrent, retry, and reconciliation behavior; preserve accurate impression/click reporting.
6. **Load and soak tests:** seed synthetic datasets containing 100k, 750k, and 1m individual in-feed advert units. Separately vary the number of campaigns, advertisers, creatives per campaign, geographies, sparse/dense targeting, expired adverts, and ineligible ratios. Run representative concurrent feed traffic. Report p50/p95/p99 latency, query reads, write amplification, error rate, placement fairness/starvation, event loss/duplication, and cost.
7. **Canary and rollback:** only after explicit approval, enable for a small controlled cohort, compare against current feed, monitor, and retain a one-step rollback to the existing delivery path.

## Release gates

Do not claim readiness for the 750k–1m in-feed advert inventory until all of the following are demonstrated:

- No full campaign collection scans in the serving path.
- Every serving query is bounded and uses deployed indexes.
- No paid campaign is served before payment/approval or after expiry/pause.
- No campaign is systematically starved under the agreed fairness test.
- Paid contracted delivery is not silently reduced by internal quotas.
- Impression/click events are idempotent under concurrency and reconciled.
- Ordinary feed latency and availability remain within agreed budgets.
- Login, sign-up, dashboards, translations, Arabic RTL, accessibility, SOS, and payment regression suites pass.
- Load and soak reports demonstrate 750k and 1m individual in-feed advert units under an agreed concurrent traffic profile, with campaign and advertiser counts reported separately.
- Production rollout is separately approved.

## Explicitly out of scope for this foundation

- Any live database migration or index deployment.
- Any change to Firebase rules, authentication, payment, pricing, Flutterwave, Render, Cloudflare, or secrets.
- Any change to the feed UI, translation files, accessibility behavior, or user settings.
- Any claim that current production already supports 750,000 to 1,000,000 individual in-feed advert units.


## Mandatory advertiser payment, receipt, and fulfilment workstream

This is a first-class deliverable of the scaling programme, not a later optional task. The existing USD Flutterwave checkout and receipt foundation must be preserved and fully verified as campaign volume grows.

### Existing main-branch implementation to preserve

- Advertiser checkout initialization validates the signed-in, email-verified advertiser, campaign ownership, approved content, package, exact USD amount, and campaign duration.
- Checkout records and per-campaign locks prevent conflicting/reused checkout references.
- Payment verification and recovery independently query Flutterwave from the server and validate successful status, transaction reference, exact amount/currency, advertiser email, and campaign/package association.
- Campaign/payment/checkout/lock records are reconciled before paid status is accepted.
- The receipt builder requires matching server-verified paid records and creates a unique Inclura advertising receipt with campaign, package, amount, currency, date, advertiser, Flutterwave transaction ID, and payment reference.
- The advertiser dashboard retrieves the receipt from the authenticated IFSE backend and provides a print/save flow.

These controls are implemented in the current source, but a successful real live payment and end-to-end receipt issuance have not yet been proven by a production transaction. Automated tests are not a substitute for that live proof.

### Required work and release gates

- Preserve the existing USD package prices, live public-key configuration, main IFSE backend routing, and Flutterwave secret handling. Do not add bank transfer or change currencies as part of this work.
- Test initialization, checkout cancellation, callback verification, lost-callback recovery, duplicate callbacks, replay attempts, wrong amount/currency, wrong advertiser, wrong campaign, and concurrent verification.
- Confirm campaign activation happens exactly once and only after Flutterwave independently confirms the exact successful payment.
- Confirm receipt retrieval is authenticated, available only to the owning advertiser, and impossible for pending/failed/unmatched payments.
- Confirm receipt generation/retrieval is idempotent and that retrying a successful verification cannot create conflicting receipts or reactivate a campaign twice.
- Confirm the receipt print/save experience works on mobile browsers as well as desktop, with no blank or incomplete receipt.
- Confirm advertiser reporting reflects the paid campaign and its delivery metrics after activation.
- Run all payment/receipt regression tests on every advertising delivery change. No delivery release may bypass them.
- Separately, complete one authorized real live transaction and verify Flutterwave transaction status, paid campaign activation, and the complete receipt. Never initiate a charge during automated testing.

Payment completion, receipt issuance, and campaign delivery must be joined by a traceable campaign/payment reference so advertisers can follow the full journey without manually uploading proof of payment.


## Implementation progress — isolated projection primitive

- Added `backend/src/services/advertisementDeliveryProjection.js` with deterministic 32-way campaign partition assignment, normalized country/state targeting metadata, and a pure projection builder.
- Added a transaction-based synchronizer that reads the canonical campaign and writes or removes only its delivery projection. Missing, unapproved, expired, or unpaid fixed-price campaigns remove the projection; future approved campaigns are retained as scheduled.
- Added unit coverage for stable partitioning, paid/approval/schedule gates, geographic normalization, non-mutation of canonical records, and transactional projection creation/removal.
- Added the new test file to the backend test command.
- Deliberately not connected to checkout, moderation, campaign edits, or the production feed yet. No backfill, Firestore index/rules change, feature flag activation, Render deploy, or Cloudflare deploy has occurred. Next implementation gate is lifecycle integration tests, including payment success/replay, approval, pause, expiry, edits, and stale/out-of-order updates, before any feed reads this projection.


### Payment-to-projection lifecycle integration

- The server-side Flutterwave `/verify` route now synchronizes the campaign delivery projection only after the authoritative payment transaction commits.
- Projection synchronization re-reads the canonical campaign in a Firestore transaction. A failed projection write returns a retryable response explicitly telling the advertiser not to pay again; repeating verification for the same verified transaction remains idempotent and repairs the projection.
- The payment/receipt HTTP integration test now asserts that a verified payment creates a scheduled projection and that a duplicate verification callback preserves the paid state and projection.
- The existing receipt path remains after payment verification, and the integration test still retrieves the verified USD receipt for the same transaction.
- This does not yet switch feed reads to projections. Approval/moderation and campaign-edit/pause/expiry lifecycle hooks, projection reconciliation/backfill, and large-scale load testing remain required before rollout.
