/**
 * Ads module entry point.
 * Initializes all ad formats via the controller. Respects "Remove Ads"
 * purchase — when the player owns it, no ads are shown at all.
 *
 * Public API (game code only touches these):
 * - initAds(): one-time init, called from app/_layout.tsx
 * - canShowRewarded(placement?): placement-aware availability (revive
 *   placements are capped at 1/session)
 * - showRewarded(placement): resolves with the reward amount; rejects
 *   if capped, not loaded, or closed before earning
 * - maybeShowInterstitial(placement): 'ad' | 'house' | 'rewarded_xpromo' | 'skipped'
 * - AdBanner: menu/shop banner component
 * - getAdSegment() / getAdTuning(): current segment + tuning (debugging)
 * - getExperimentVariant(id) / trackExperimentExposure(id): A/B testing
 */
export { initAds } from './adController';
export { canShowRewarded, showRewarded } from './rewarded';
export { maybeShowInterstitial } from './interstitial';
export { AdBanner } from './Banner';
export { getAdSegment } from './segments';
export {
  getAdTuning,
  getExperimentVariant,
  trackExperimentExposure,
  initRemoteConfig,
} from './remoteConfig';
