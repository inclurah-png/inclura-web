# Advertising event accounting: quota-lease design

Status: staged implementation. Fixed-point planning, transactional reservation, lease event consumption and expiry reconciliation are implemented as isolated services on this feature branch. The production event route remains unchanged and does not use leases.

## Verified current behaviour

At the current advertising-feed branch, `POST /:adId/events` runs a Firestore transaction that reads the campaign document and the member/day event document, then writes the event and increments counters on the same campaign document. This preserves a simple atomic budget and impression-limit check, but every event for a popular campaign contends on one document.

The advertiser dashboard creates pending campaign documents. The administrator approval screen sets CPM/CPC rates, daily budget and maximum impressions. The event endpoint is server-side and Firestore rules deny browser writes to `advertisementEvents`.

## Required invariants

1. A member/campaign/event-type/UTC-day event is recorded at most once.
2. Total committed spend plus outstanding reservations never exceeds the campaign budget.
3. Daily committed spend plus outstanding reservations for that UTC day never exceeds the daily budget when a daily cap is configured.
4. Committed impressions plus outstanding impression reservations never exceed `maxImpressions` when that limit is configured.
5. Clicks consume CPC budget but do not consume impression slots.
6. A duplicate, expired, paused, rejected, not-yet-started or exhausted campaign cannot consume a reservation.
7. A failed event write must not consume a quota permanently; retries must be safe.
8. Existing campaign reporting fields remain meaningful, and the dashboard must distinguish committed spend from reserved spend if reservations are exposed.

## Proposed architecture: bounded quota leases

Do not replace the campaign counter with unbounded distributed increments. That would make hard budget and impression caps race-prone.

Instead, reserve small, bounded quota leases in a short transaction against the campaign's authoritative accounting document. A lease reserves:
- a maximum USD amount against the remaining total campaign budget;
- a maximum USD amount against the remaining daily budget for its UTC day, if configured;
- a maximum number of impression slots, if `maxImpressions` is configured;
- an expiry and immutable campaign/rate version.

The reservation transaction must calculate availability from committed spend plus all outstanding reservations. It must refuse to create a lease if any cap has no remaining capacity. The lease allocation must never exceed any one of the applicable caps.

Event requests are assigned to one of a fixed number of lease partitions. The event transaction reads the idempotency record and that lease, verifies lease status, expiry, campaign/rate version, remaining USD and (for impressions) remaining impression slots, then atomically creates the event and decrements that lease. It does not update the campaign's hot aggregate counters on every event.

Lease creation/replenishment is deliberately less frequent than event recording. The number of partitions and lease size must be configurable and conservative; they must be tuned from load tests rather than guessed.

## Accounting and lifecycle requirements

- Keep total and daily reservations separate. A lease must satisfy both limits; unused daily reservation cannot roll into another UTC day.
- Reserve impression slots separately from click spend. CPC clicks must not consume impression capacity.
- Use integer micro-USD (or another explicitly documented fixed-point unit) for all quota arithmetic. Do not use binary floating-point for budget enforcement.
- Use collision-safe event IDs, such as a SHA-256 digest of a canonical, length-delimited tuple of UID, campaign ID, event type and UTC day. Preserve the original tuple in the event document for audit.
- A lease cannot be reclaimed while a request may still be using it. Expiry requires a grace period and a transactional close/reconciliation step.
- Closing a lease releases only its unused reservations, exactly once. Used amounts become committed accounting totals. Reconciliation must be idempotent.
- A campaign pause, rejection, rate change, budget reduction or schedule change must invalidate or safely drain existing leases. The campaign version checked by every lease must prevent old-rate leases from continuing.
- Existing campaigns require a migration path. Do not infer reservations as zero if a prior deployment may already have in-flight events. Reconcile committed counters before enabling leases.
- Preserve the current event API response contract for duplicate/unavailable/limit/budget outcomes unless a deliberate versioned API change is approved.

## Implementation sequence

1. Add fixed-point quota arithmetic and canonical event-key helpers with unit tests.
2. Add the transactional allocator, lease event-consumption transaction and expiry close/reconciliation. Unit tests cover concurrent reservations, event idempotency, lease caps, stale campaign versions and one-time closure.
3. Add lease-backed event recording behind a disabled feature flag. Keep the existing path as the default.
4. Add migration/reconciliation tooling and tests for legacy campaigns before enabling the flag.
5. Add concurrency/load tests with the Firestore emulator (or an isolated test project), including duplicate bursts, many members, multiple lease partitions, lease expiry and campaign pause/rate changes.
6. Compare committed spend, reserved spend, impressions and clicks against a serial reference model. Any cap overrun or accounting mismatch blocks rollout.
7. Enable gradually only after tests pass; verify Render deployment and live API behaviour separately from GitHub CI. Do not enable via PR merge alone.

## Required test matrix

- Same member submits the same event concurrently many times: exactly one event is committed.
- Different members submit events concurrently against one lease: no negative remaining quota and no cap overrun.
- Different lease partitions are exercised concurrently: aggregate reserved plus committed spend stays within total and daily caps.
- Impression cap is approached concurrently: committed plus reserved impressions never exceeds the cap.
- CPC clicks and CPM impressions compete for the same total/daily budget without overspending.
- UTC midnight boundary: yesterday's daily reservation cannot be spent today or silently carried over.
- Lease expires while a request is in flight: either the event commits within a valid lease or it is safely rejected/retried.
- Campaign paused or rates/budgets changed while leases exist: old leases cannot spend under stale terms.
- Crash/retry around event creation and lease closure: no double charge, lost quota or duplicate event.
- Legacy campaign with existing counters: migration starts from reconciled committed values and does not reset usage.

## Rollout guardrails

This staged implementation is not a claim of 100,000-campaign or high-throughput readiness. The current transaction tests use a serialized in-memory Firestore test double; they are not the Firestore emulator or a production load test. Production route integration behind a disabled feature flag, migration tooling, Firestore-emulator concurrency tests and load testing remain outstanding. No production feature flag, Render service, Firestore index or Firebase production data is changed by this stage.
