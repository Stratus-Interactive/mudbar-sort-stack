/**
 * Interstitial ad manager.
 * Rules (from monetization playbook + the Block Blast research):
 * - ONLY at natural breaks (level complete, run end) — never after a fail,
 *   never mid-action. Poor timing cuts D7 retention 10–25%.
 * - Per-segment cooldown + per-session cap (policy.ts, tuned by Remote
 *   Config): high 45s/12, standard 60s/8, low 120s/4. New users (first 7
 *   days) get no interstitials at all.
 * - eCPM floor: skip when the rolling 7-day average paid value per
 *   interstitial impression is below the floor with enough samples.
 * - Every 5th slot is a house cross-promo ad instead (see crosspromo).
 * - Every 8th slot is a REWARDED cross-promo (higher value, less frequent).
 */
import {
  InterstitialAd,
  AdEventType,
} from 'react-native-google-mobile-ads';
import { AD_UNITS } from './config';
import { Analytics, track } from '../analytics';
import { shouldShowHouseAd, getHouseAdGame } from '../crosspromo/houseAds';
import { shouldShowRewardedCrossPromo } from '../crosspromo/RewardedCrossPromo';
import { checkInterstitialAllowed } from './policy';
import { getAdTuning } from './remoteConfig';
import { getAdSegment } from './segments';
import { attachPaidListener, getCachedAveragePaidValueUsd } from './revenue';

let interstitialAd: InterstitialAd | null = null;
let isLoaded = false;
let lastShownAt = 0;
let interstitialCounter = 0;
let shownThisSession = 0;

function createAd(): InterstitialAd {
  const ad = InterstitialAd.createForAdRequest(AD_UNITS.interstitial, {
    requestNonPersonalizedAdsOnly: true,
  });
  ad.addAdEventListener(AdEventType.LOADED, () => {
    isLoaded = true;
  });
  ad.addAdEventListener(AdEventType.CLOSED, () => {
    isLoaded = false;
    interstitialAd = createAd();
    interstitialAd.load();
  });
  ad.addAdEventListener(AdEventType.ERROR, () => {
    isLoaded = false;
  });
  attachPaidListener(ad, 'interstitial', () => currentPlacement);
  return ad;
}

/** Placement of the ad currently showing (for paid-event attribution). */
let currentPlacement: string | undefined;

export function initInterstitialAds(): void {
  interstitialAd = createAd();
  interstitialAd.load();
}

/**
 * Attempt to show an interstitial at a natural break.
 * @param placement e.g. "level_complete", "run_end"
 * @returns 'ad' | 'house' | 'rewarded_xpromo' | 'skipped'
 *   - 'house' means the caller should render the cross-promo house ad
 *   - 'rewarded_xpromo' means the caller should render the rewarded
 *     cross-promo card (every 8th slot, higher value)
 */
export function maybeShowInterstitial(
  placement: string,
): 'ad' | 'house' | 'rewarded_xpromo' | 'skipped' {
  const now = Date.now();
  const { average, samples } = getCachedAveragePaidValueUsd('interstitial');
  const verdict = checkInterstitialAllowed(
    getAdSegment(),
    getAdTuning(),
    {
      lastShownAtMs: lastShownAt,
      shownThisSession,
      averagePaidValueUsd: average,
      paidSamples: samples,
    },
    now,
  );
  if (!verdict.allowed) {
    return 'skipped';
  }
  interstitialCounter += 1;

  // Every 8th slot → rewarded cross-promo (exclusive reward incentive)
  // Check before house ads so the 8th slot isn't swallowed by the 5th-slot rule
  // (8 and 5 are coprime — they only collide every 40th slot, which is fine)
  //
  // NOTE: the caller is responsible for fetching the game via
  // getRewardedCrossPromoGame() and tracking via trackRewardedCrossPromoShown().
  // We do NOT fetch here — that would advance the round-robin twice and
  // misattribute the impression.
  if (shouldShowRewardedCrossPromo(interstitialCounter)) {
    lastShownAt = now;
    shownThisSession += 1;
    return 'rewarded_xpromo';
  }

  // Every 5th slot → house cross-promo ad (zero cost, full control)
  if (shouldShowHouseAd(interstitialCounter)) {
    lastShownAt = now;
    shownThisSession += 1;
    // Async — fire and forget; fall through to AdMob if no game configured
    void getHouseAdGame().then((game) => {
      if (game) {
        void track('house_ad_shown', { target_game: game.slug });
      }
    });
    return 'house';
  }

  if (!isLoaded || !interstitialAd) {
    return 'skipped';
  }
  lastShownAt = now;
  shownThisSession += 1;
  currentPlacement = placement;
  interstitialAd.show().catch(() => {
    /* ad show failures are silent — never block gameplay */
  });
  void Analytics.adWatched(placement, 'interstitial');
  return 'ad';
}
