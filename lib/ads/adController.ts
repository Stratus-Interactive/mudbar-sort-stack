/**
 * Ad controller — the single orchestrator for all ad formats.
 *
 * Owns init order and session state; the format modules (rewarded.ts,
 * interstitial.ts, Banner.tsx) own ad-object lifecycle and delegate
 * gating to policy.ts. Game code calls this module's public API via
 * lib/ads/index.ts and never touches the format modules directly.
 *
 * Init order:
 * 1. MobileAds().initialize()
 * 2. Remote Config (local defaults today; Firebase later)
 * 3. Player segmentation (session count, payer status, geo/device, ad history)
 * 4. If the player owns Remove Ads: stop — no ads load at all
 * 5. Preload rewarded + interstitial, reset session counters
 *
 * Failures are fail-open: if segmentation or config fails, ads still
 * init with the most conservative policy (new-user rules apply).
 */
import { MobileAds } from 'react-native-google-mobile-ads';
import { Analytics } from '../analytics';
import { FirebaseRemoteConfigProvider } from './firebaseRemoteConfig';
import { initInterstitialAds } from './interstitial';
import { initRemoteConfig } from './remoteConfig';
import { refreshRevenueCache } from './revenue';
import { initRewardedAds, resetRewardedSessionCount } from './rewarded';
import { initSegments } from './segments';

let initialized = false;

export async function initAds(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    await MobileAds().initialize();
  } catch (e) {
    console.warn('[ads] MobileAds init failed', e);
    return;
  }

  const tuning = await initRemoteConfig(new FirebaseRemoteConfigProvider());
  // Revenue cache first: the interstitial eCPM floor needs it synchronously.
  await refreshRevenueCache();
  const segment = await initSegments(tuning.newUserAdFreeDays);

  void Analytics.adSegment({
    tier: segment.tier,
    isNew: segment.isNew,
    isPayer: segment.isPayer,
    geoTier: segment.geoTier,
    deviceTier: segment.deviceTier,
    rewardedProfile: segment.rewardedProfile,
    sessions: segment.sessionCount,
    score: segment.score,
  });

  // Skip ad loading entirely for remove-ads owners
  if (segment.isPayer) {
    console.log('[ads] Remove Ads owned — skipping ad init');
    return;
  }
  initRewardedAds();
  initInterstitialAds();
  resetRewardedSessionCount();
}

export { getAdSegment } from './segments';
export { getAdTuning, getExperimentVariant, initRemoteConfig } from './remoteConfig';
export { canShowRewarded, showRewarded } from './rewarded';
export { maybeShowInterstitial } from './interstitial';
export { AdBanner } from './Banner';
