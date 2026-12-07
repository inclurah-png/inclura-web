# Advertising event accounting and commercial delivery contract

Status: **the quota-lease implementation in this branch is experimental and is not approved for production integration.** It must not be used to ration, reduce, pause or silently cap a service that an advertiser has purchased.

## Commercial rule

1. The advertiser chooses the advertising service/package, placements, format, duration and other deliverables offered by Inclura.
2. Inclura applies the published/approved normal charges for that booking and bills the advertiser under the agreed payment terms.
3. Inclura delivers the booked service. Internal database, infrastructure or operating-cost targets must never reduce the advertiser's purchased reach, delivery, placement, duration or other agreed deliverables.
4. Inclura manages its own operating expenses through efficient code, queries, reporting and infrastructure. It must not transfer those savings to the advertiser by reducing service.
5. Any delivery limit must be an explicit part of the advertiser's accepted booking or a clearly disclosed policy/safety rule—not an internal quota invented to protect Inclura's infrastructure costs.
6. Payment state, campaign approval, legal/safety checks and the actual booking terms remain authoritative. An internal accounting mechanism cannot override them.

## What accounting is allowed to do

- Record genuine impressions and clicks accurately.
- Prevent duplicate event records and duplicate billing.
- Calculate charges from the agreed rate card and the advertiser's accepted booking.
- Keep an auditable record of the booking, payments, delivery and charges.
- Produce reporting without unnecessary database reads/writes.

Accounting is not allowed to silently reduce booked delivery. A technical failure must be surfaced and handled under the booking's service terms; it must not be disguised as successful delivery.

## Verified current implementation

At the advertising-feed branch, `POST /:adId/events` uses a Firestore transaction that reads the campaign and member/day event, creates the event once, and updates campaign counters. This is simple and atomic but all events for a popular campaign contend on the campaign document.

The advertiser dashboard creates pending campaign documents. The administrator approval flow currently supplies CPM/CPC rates, daily budget and maximum impressions. Before changing this model, inspect the actual advertiser booking/payment flow and confirm which values are advertiser-selected booking terms versus administrator-set pricing or operational metadata. Do not assume that every legacy `budget`, `dailyBudgetUsd` or `maxImpressions` field represents a contractual advertiser choice.

## Why the current lease code is not approved

The isolated lease service reserves spend and impression slots and rejects events when a lease's remaining spend or impression slots are exhausted. It also requires campaign/version checks on event recording and reconciles reserved quota later.

Although this can protect accounting caps, it introduces additional documents, transactions, reconciliation and failure modes. More importantly, if its reservation values are not derived from the exact accepted advertiser booking, it can become an artificial delivery ceiling. Therefore:

- Do not connect `reserveAdvertisementQuotaLease` or `recordAdvertisementQuotaLeaseEvent` to the production event route.
- Do not make lease exhaustion a reason to withhold a booked impression or click.
- Do not interpret this experimental implementation as the approved advertising architecture.
- Keep this PR unmerged until the booking and billing contract is mapped and a simpler, commercially correct design is reviewed.
- Preserve existing production behaviour while that review is pending.

## Preferred technical direction

1. First map the actual booking form, accepted price/rate, payment state, approval, schedule and promised deliverables.
2. Make the accepted booking the source of truth for what Inclura must deliver and what the advertiser owes.
3. Keep event idempotency and accurate charge calculation. Use fixed-point arithmetic for money where appropriate.
4. Avoid per-event writes to one hot campaign aggregate where practical, but do not replace it with a single hot lease document or a complicated allocator that costs more than it saves.
5. If aggregation is needed, use a measured, bounded reporting strategy that cannot lose billable events or change booked delivery.
6. Retain sufficient event evidence for billing disputes and fraud review; define retention deliberately rather than allowing unlimited growth.
7. Test duplicate events, concurrent events, payment/booking changes, campaign pause, refunds and reporting reconciliation against the agreed contract.
8. Compare Firestore operation counts and actual load before adding queues, shards, leases, scheduled workers or new infrastructure.

## Release gates

- Confirm the advertiser-facing booking and payment contract from source code.
- Demonstrate that booked deliverables are not reduced by internal quota or infrastructure settings.
- Verify event records and billing are idempotent and auditable.
- Run unit and Firestore-emulator concurrency tests for any proposed accounting change.
- Verify GitHub CI, Cloudflare Pages and Render independently.
- No production route switch, Firebase data migration, feature-flag enablement, merge or production deployment is authorized by this document.

The purpose of scalability work is to help Inclura serve more advertisers reliably and economically **without reducing the service they purchased**.