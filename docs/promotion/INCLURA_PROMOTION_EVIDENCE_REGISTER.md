# Inclura Promotion Evidence Register

**Purpose:** One maintained source of truth for positive, supportable Inclura test results across product areas. This register is intended for the promotion drive and is updated as new tests are completed.

**Last consolidated:** 13 December 2026  
**Repository:** [inclurah-png/inclura-web](https://github.com/inclurah-png/inclura-web)  
**Production surfaces:** [Inclura web app](https://inclura-web.pages.dev) · [Firebase Hosting](https://inclura-prod-90734.web.app) · [Main IFSE backend](https://inclura-ifse-backend.onrender.com)

## How to read this register

- **Live/manual:** A user-visible test was reported working on the live app or production service.
- **Production deployment:** A build or deployment completed successfully; this proves deployment, not every feature's end-to-end behaviour.
- **CI/unit/emulator:** Automated tests passed in CI or an isolated emulator. This is engineering evidence, not proof of live-user performance.
- **Partial:** One part worked, while the full journey remains unverified.
- **Not promotion-claimable:** Excluded from positive claims until the missing test is completed.

Do not convert a deployment success into a claim that every feature works. Do not present emulator or synthetic results as production capacity. No secrets, tokens, private keys, service-account contents, or environment-variable values belong in this document.

---

## 1. Positive results suitable for the evidence file

### A. Core app, authentication and navigation

| Date | Area | Positive result | Evidence class | Scope / limitation |
|---|---|---|---|---|
| 21 Nov 2026 | Google sign-in | Google authentication completed through Firebase and returned to an existing Inclura account. | Live/manual, recorded in project conversation | Existing-account sign-in only. New-user Google registration was not verified. |
| 13 Dec 2026 | Main app login | User reported that the live site loaded and login completed smoothly. | Live/manual, user-reported | This confirms that observed login session; it is not a complete authentication regression suite. |
| 20 Nov 2026 | Creator area | Creator Opportunities deployment succeeded; Creator Profile opened; Creator Content navigated to Reels. | Production deployment + live/manual, recorded in project conversation | Reels navigation was confirmed; media publishing/playback and creator monetisation were not established by this check. |

### B. Social feed and sharing

| Date | Area | Positive result | Evidence class | Scope / limitation |
|---|---|---|---|---|
| 13 Dec 2026 | Main feed advertising placement | User reported that an advert appeared at the fifth position in the feed after login. | Live/manual, user-reported | Confirms one observed placement. It does not prove delivery scale, long-run pacing, advertiser fairness, or all audience segments. |
| 21 Nov 2026 | Social sharing integration | Unified sharing UI was reported deployed for Facebook, Instagram, X, LinkedIn, Reddit, Threads, WhatsApp and Telegram. | Production deployment, recorded in project conversation | Actual platform share click-through was not confirmed. Watermark processing was reported slow; do not claim sharing completion or watermark performance. |

### C. Notifications and emergency support

| Date | Area | Positive result | Evidence class | Scope / limitation |
|---|---|---|---|---|
| Date not captured in consolidated notes | Push notifications / FCM | Recorded successful state: service worker active, permission granted, token issued, registration saved, and push test delivered. | Live/manual or environment test, recorded in project notes | Preserve as a positive notification smoke test. Recover the original dated run/log before using as a formal third-party claim. |
| 3 Dec 2026 | Family Emergency Dashboard | A fix was merged for dashboard subscription/loading/error handling and passed the required repository validation noted in the PR. | Code/CI validation | This is not evidence that an SOS dispatch reached a recipient or that emergency response was completed. See PR #48. |

### D. Advertising platform and advertiser workflow

| Date | Area | Positive result | Evidence class | Scope / limitation |
|---|---|---|---|---|
| 7 Dec 2026 | Advertiser submission and admin review | Test campaign submission was recorded as pending, visible to the owner admin, and later shown as approved. | Live/manual, recorded in project conversation | Live sponsored-feed delivery was not verified in that test. |
| 13 Dec 2026 | Advertiser checkout initialization | Live advertiser dashboard proceeded to Flutterwave checkout and displayed **USD 49** for the Starter/small package. | Live/manual, user-reported | Checkout initialization only. No successful charge, verified settlement, or completed receipt was confirmed. |
| 13 Dec 2026 | Advert backfill dry run | Dry-run scanned 4 campaigns; 1 was identified as eligible to project and 3 as not eligible. | Workflow execution, recorded in project notes | Dry run did not write production projections. |
| 13 Dec 2026 | Advert backfill apply-confirmed | Apply-confirmed run scanned 4; projected 1; failed 0. | Workflow execution, recorded in project notes | This confirms one projection write in the backfill operation, not live feed delivery or inventory capacity. See PR #142. |
| 13 Dec 2026 | Qualified impression logic | Automated tests were added for counting an impression only after at least 50% visibility for a continuous 1 second while the tab is foregrounded; timer resets when visibility threshold is lost or tab is hidden. | Unit/CI, PR merged | This validates the measurement rule in tests, not a full production impression event from a real member session. See PR #143. |
| 13 Dec 2026 | Advertiser-balanced rotation | Regression test passed for selecting across distinct advertisers in rounds, while allowing later campaigns from the same advertiser when fewer advertisers are eligible. | Unit/CI, PR merged | Selector behaviour test only; not proof of live delivery fairness at scale. See PR #144. |
| 13 Dec 2026 | Synthetic advert inventory preflight | CI preflight exercised 100,000, 750,000 and 1,000,000 synthetic in-feed advert units and 1,000 synthetic feed requests; deterministic 32-way partition distribution was checked. Recorded skew: 3.26%, 0.94%, 0.76%; selector CPU: 25ms, 130ms, 172ms respectively. | Synthetic in-memory CI test, PR merged | Algorithm/partition-distribution evidence only. It did not exercise Firestore, HTTP serving, real concurrency, production latency, billing/read costs, or certify 750k–1m production capacity. See PR #145. |
| 13 Dec 2026 | Firestore-backed HTTP concurrency | Firestore Emulator test sent 8 simultaneous HTTP feed requests and verified 32 unique partition windows, 32 unique campaign IDs, preserved cursor state, and zero HTTP errors. | Firestore Emulator + CI, PR merged | Isolated demo emulator only; not production Firestore capacity or production traffic. See PR #146. |
| 13 Dec 2026 | Concurrent HTTP latency measurement | Corrected test measures actual elapsed time around each HTTP request and JSON parsing. Main-branch run: 8 concurrent requests, 32 unique campaigns, 32 unique partitions, 3,699.3ms total; request p50 3,063.8ms, p95 3,683.6ms; 0 HTTP errors; 1 test passed, 0 failed. | Main-branch Firestore Emulator CI | These are emulator measurements only. Do not quote as production response times or capacity. See PR #147 and main workflow run below. |

### E. Admin, security and platform engineering

| Date | Area | Positive result | Evidence class | Scope / limitation |
|---|---|---|---|---|
| 7 Dec 2026 | Admin dashboard resilience | PR #89 corrected an enterprise-count collection reference and prevented one denied Firestore metric from blanking the whole dashboard; unavailable secure-only metrics remain visibly unavailable rather than broadening client access. | Code/CI validation and merged change | Do not claim every admin metric is live until each authorized metric is separately checked. |
| 9 Dec 2026 | Advertising checkout security | PR #97 added campaign-scoped checkout locks, stable references across retries/tabs, transactional activation checks, canonical location normalization, backend-only payment records, and security-rule tests. | Unit/CI/emulator validation, merged change | The PR explicitly left Flutterwave sandbox scenarios (success/failure/duplicate/retry/callback races) and legacy pending-checkout review outstanding. Not evidence of a completed live payment. |
| 13 Dec 2026 | Main branch build and deployment | Main frontend production build/backend tests, Firestore Emulator concurrency workflow, and Firebase Hosting deployment completed successfully for commit `42c222436ae808e02718180cb1d55fafc5a8e55e`. Main IFSE Render deployment also reached live for this commit. | Production deployment + CI | Cloudflare Pages was not independently verified in this deployment check. Render deployment status was verified; do not claim a separate health-endpoint HTTP check. |

---

## 2. Primary evidence links

### Recent merged engineering work

- [PR #89 — Admin dashboard Firestore metric failures](https://github.com/inclurah-png/inclura-web/pull/89)
- [PR #142 — Advert backfill workflow secret mapping (no secret values exposed)](https://github.com/inclurah-png/inclura-web/pull/142)
- [PR #143 — Qualified sponsored impression visibility rule](https://github.com/inclurah-png/inclura-web/pull/143)
- [PR #144 — Advertiser-balanced projected selection](https://github.com/inclurah-png/inclura-web/pull/144)
- [PR #145 — Synthetic 100k–1m inventory preflight](https://github.com/inclurah-png/inclura-web/pull/145)
- [PR #146 — Firestore Emulator / concurrent HTTP feed test](https://github.com/inclurah-png/inclura-web/pull/146)
- [PR #147 — Actual concurrent HTTP latency measurement](https://github.com/inclurah-png/inclura-web/pull/147)

### Main-branch verification for commit `42c222436ae808e02718180cb1d55fafc5a8e55e`

- [Main Firestore Emulator concurrency workflow](https://github.com/inclurah-png/inclura-web/actions/runs/49155057933)
- [Main Firebase Hosting deployment](https://github.com/inclurah-png/inclura-web/actions/runs/49155057918)
- [Main frontend production build and backend tests](https://github.com/inclurah-png/inclura-web/actions/runs/49155057909)
- [Main IFSE Render service dashboard](https://dashboard.render.com/web/srv-d9f80trbc2fs73e6p0n0)

### Product surfaces

- [Inclura on Cloudflare Pages](https://inclura-web.pages.dev)
- [Inclura Firebase Hosting](https://inclura-prod-90734.web.app)
- [Main IFSE backend service](https://inclura-ifse-backend.onrender.com)

---

## 3. Results deliberately excluded from positive promotion claims

These items are retained here to prevent accidental overstatement:

1. **750,000–1,000,000 production advert capacity:** not yet certified. Synthetic selector tests and emulator concurrency tests are useful engineering evidence, not production capacity evidence.
2. **Live paid Flutterwave transaction and receipt:** checkout initialization reached the USD 49 checkout screen, but a completed live payment and verified receipt are not recorded here.
3. **Advert delivery lifecycle end-to-end:** campaign create/edit/approve/pay/pause/expire lifecycle still needs a full isolated test; one approved test campaign did not prove feed delivery.
4. **End-to-end impression event:** qualified-visibility rule has unit tests, but a genuine member-session impression event and reporting reconciliation still need verification.
5. **SOS dispatch and recipient receipt:** no positive end-to-end emergency dispatch result is recorded in this consolidated evidence.
6. **New-user registration:** Google sign-in to an existing account was confirmed; new-user registration was not.
7. **Full localisation/accessibility coverage:** no comprehensive pass across all 13 languages, Arabic RTL, login/dashboard parity, high contrast, text sizing, voice guidance, reduce motion, and motor/large controls is recorded in this evidence set.
8. **Media upload and social share completion:** creator navigation was confirmed, but a complete upload/playback/share workflow is not established by the positive checks listed above.
9. **Cloudflare Pages latest deployment:** not independently verified for the 13 December commit listed above.

---

## 4. Promotion-safe summary

Inclura has recorded positive user-observed checks across login, creator navigation, feed ad placement, advertiser submission/review, and checkout initialization. Its engineering pipeline has also passed automated build, backend, security-rule, selector, synthetic-inventory, and Firestore Emulator concurrency checks. A recent isolated concurrency test verified eight simultaneous feed requests, 32 unique campaigns/partitions and zero HTTP errors.

The evidence supports saying that **Inclura is actively tested, has working product flows demonstrated in selected live checks, and has a growing automated validation suite**. It does not yet support claiming completed live payment settlement, end-to-end SOS delivery, complete accessibility/localisation coverage, or certified production delivery capacity for one million adverts.

---

## 5. Update protocol

For every new positive test, add one row with:
- date and time (timezone included where available);
- product area and exact scenario;
- observed result and measured values;
- environment: production/live, staging, emulator, or CI/unit;
- evidence link (workflow, PR, deployment, screenshot, or test report);
- limitation or untested adjacent behaviour.

Only mark a result **Live verified** when the user-visible production flow or production event is actually observed. Keep failures and unresolved checks in a separate follow-up/testing tracker; do not erase them or convert them into passes.
