# Adaptive ads — how the system works

Implemented 2026-11-29 from the Block Blast research
(`~/workspace/research_notes/block-blast-ads-puzzle-market-20261129-2331/report.md`).
The legit techniques, adapted for a pre-launch indie portfolio. The
deceptive ones (forced-loss "lethal puzzle", rigged difficulty,
per-user ML pricing, server-delivered game logic) were **not** built —
see "What was deliberately not copied" below.

## The pieces

| File | Job |
|---|---|
| `lib/ads/adController.ts` | Orchestrator: init order, payer gate, session start. The one module game code talks to (via `lib/ads/index.ts`). |
| `lib/ads/remoteConfig.ts` | Ad tuning parameters + provider interface. Local defaults today; Firebase adapter plugs in later (see `FIREBASE_SETUP.md`). Also owns A/B test variant reads. |
| `lib/ads/segments.ts` | Player segmentation: value tier `high` / `standard` / `low`, plus `isNew` and `isPayer`. Rule-based, on-device, no ML. |
| `lib/ads/policy.ts` | Pure gating functions (cooldowns, caps, floors, revive cap). No I/O — unit-testable. |
| `lib/ads/revenue.ts` | Impression-level revenue: every paid impression logged (7-day rolling) + sent to PostHog as `ad_revenue`. |
| `lib/ads/rewarded.ts` | Rewarded lifecycle. Reject-on-close, placement-aware caps, high-floor unit for high-value players. |
| `lib/ads/interstitial.ts` | Interstitial lifecycle. Policy-gated, keeps the 5th-slot house ad and 8th-slot rewarded cross-promo. |
| `lib/ads/Banner.tsx` | Menu/shop banner with `onPaid` revenue reporting + remote kill-switch. |
| `lib/ads/config.ts` | Ad unit IDs (env vars) + fallback caps. |

## Segmentation (rule-based, no ML)

Scored per launch from on-device signals only:

- **Geo tier** (region from device locale, no permission): high = US/CA/GB/AU/JP/etc. (+3), mid = everything else (+2), low = IN/BR/ID/PH/etc. (0).
- **Device tier** (expo-device totalMemory): 6GB+ (+1), 3GB+ (0), under 3GB (−1).
- **Rewarded profile**: completer (+3), watcher (+1), never (−1), unknown (0).
- **Observed 7-day ad revenue**: > $0.10 (+2), > $0.02 (+1).
- **Sessions ≥ 10** (+1), **installed ≥ 30 days** (+1).

Score ≥ 7 → `high`, 4–6 → `standard`, ≤ 3 → `low`. New users are
`isNew` for their first 7 days (no interstitials, banner only).
Payers (Remove Ads owned) see no ads at all.

## Policy (defaults — tune in `remoteConfig.ts` or remotely later)

| Rule | high | standard | low |
|---|---|---|---|
| Interstitial cooldown | 45s | 60s | 120s |
| Interstitials / session | 12 | 8 | 4 |
| Rewarded / session | 2 (all tiers — it's opt-in) | | |
| Revive / session | 1 (all tiers) | | |

- **eCPM floor**: interstitials are skipped when the rolling 7-day
  average paid value per interstitial impression is under $0.002 with
  at least 5 samples. With no data yet the floor does nothing (fail-open).
- **High-floor rewarded unit**: high-tier players are served the
  optional high-floor rewarded unit when configured
  (`EXPO_PUBLIC_ADMOB_REWARDED_HIGH_FLOOR_ID`). Creating that unit in
  the AdMob console with a floor (target ~$0.02/impression) is an
  Evan step — until then the standard unit is used for everyone.
- **Revive placements** (`revive`, `continue`, `gameover_continue`) are
  capped at 1/session. The fail-offer IAP (`lib/iap/failOffer.ts`, the
  $0.99 purchase) is separate and unchanged.

## Revenue tracking

Every paid impression (interstitial, rewarded, banner) fires a PostHog
`ad_revenue` event with format, USD value, currency, precision, and
placement, and is stored in a rolling 7-day on-device log. The log
feeds two things: the eCPM floor (policy) and the observed-revenue
segmentation input. AdMob's paid value is in **dollars**, not
micro-units — the SDK already converts.

## A/B testing

- Read a variant: `getExperimentVariant('my_test')` → `'control'` by default.
- Report exposure once, when the variant actually affects play:
  `trackExperimentExposure('my_test')`.
- Experiments are assigned via Remote Config (`experiments_json` param)
  once Firebase is wired in. Firebase caps at 24 concurrent
  experiments per project, portfolio-wide — budget them.

## What was deliberately not copied

From the Block Blast teardown, these were left out on purpose:

- **Lethal puzzle / forced loss**: dealing an unwinnable board to force
  a rewarded revive. Deceptive behaviour under Apple/Google policy and
  FTC dark-pattern precedent. Our revive is offered at a genuine fail,
  once per session, player-initiated.
- **Per-user ML pricing / difficulty**: needs ~1M+ installs to train;
  the portfolio has zero. Rule-based segments are the honest substitute.
- **Server-delivered game logic**: all game logic stays in the app.
- **Inflated scores / value-gated ad rules that punish**: our
  value-gating only *reduces* ads for low-value players (longer
  cooldown, lower cap) and *protects* new users — it never manufactures
  a fail to show an ad.

## Evan's remaining steps (not code)

1. **Firebase** (optional, for remote tuning): see `FIREBASE_SETUP.md`.
   Blocked on the npm dependency-tree issue (react 19.2.0 pin) — local
   defaults work fully until then.
2. **AdMob console**: create the high-floor rewarded unit + set
   `EXPO_PUBLIC_ADMOB_REWARDED_HIGH_FLOOR_ID` per game (EAS secrets).
   Also verify the production ad unit IDs are in EAS secrets before
   launch (dev falls back to Google test IDs).
3. **EAS build**: after adding native libraries the app needs a
   development build — no new native libraries were added here, so
   existing builds are unaffected.
