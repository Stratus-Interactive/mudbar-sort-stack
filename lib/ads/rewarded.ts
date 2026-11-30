/**
 * Rewarded ad manager.
 *
 * Ketchapp pattern: rewarded ads are OPT-IN and player-initiated —
 * never forced. The player taps "watch ad for X" — always their choice.
 *
 * Caps (policy.ts, tuned by Remote Config):
 * - Max 2 rewarded opportunities per session (all tiers).
 * - Revive placements ('revive', 'continue', 'gameover_continue') are
 *   capped at 1 per session — a revive is a second chance, not a loop.
 * - Payers see no ads (enforced at init + here as a backstop).
 *
 * Close-without-reward REJECTS. This is deliberate: resolving 0 let
 * callers treat a closed ad as a completed one (the "rewarded ad
 * exploit" the games already fixed — see each game's git log).
 *
 * High-value players (segment tier 'high') use the optional high-floor
 * rewarded unit when configured (EXPO_PUBLIC_ADMOB_REWARDED_HIGH_FLOOR_ID);
 * otherwise the standard unit is used.
 */
import {
  RewardedAd,
  RewardedAdEventType,
  AdEventType,
} from 'react-native-google-mobile-ads';
import { AD_UNITS } from './config';
import { Analytics } from '../analytics';
import { checkRewardedAllowed, isRevivePlacement } from './policy';
import { getAdSegment, recordRewardedCompleted, recordRewardedOffered } from './segments';
import { getAdTuning } from './remoteConfig';
import { attachPaidListener } from './revenue';

let rewardedAd: RewardedAd | null = null;
let shownThisSession = 0;
let reviveShownThisSession = 0;
let isLoaded = false;
/** Placement of the ad currently showing (for paid-event attribution). */
let currentPlacement: string | undefined;

function getRewardedUnitId(): string {
  const segment = getAdSegment();
  if (segment.tier === 'high' && AD_UNITS.rewardedHighFloor !== AD_UNITS.rewarded) {
    return AD_UNITS.rewardedHighFloor;
  }
  return AD_UNITS.rewarded;
}

function createAd(): RewardedAd {
  const ad = RewardedAd.createForAdRequest(getRewardedUnitId(), {
    requestNonPersonalizedAdsOnly: true,
  });

  ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
    isLoaded = true;
  });
  ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, (reward) => {
    void recordRewardedCompleted();
    pendingReward?.resolve(reward.amount);
    pendingReward = null;
  });
  ad.addAdEventListener(AdEventType.CLOSED, () => {
    isLoaded = false;
    currentPlacement = undefined;
    // Preload next
    rewardedAd = createAd();
    rewardedAd.load();
    if (pendingReward) {
      // Closed without earning — REJECT, never resolve 0. Resolving 0
      // let callers grant the reward for an unwatched ad.
      pendingReward.reject(new Error('Ad closed before reward earned'));
      pendingReward = null;
    }
  });
  ad.addAdEventListener(AdEventType.ERROR, () => {
    isLoaded = false;
    if (pendingReward) {
      pendingReward.reject(new Error('Rewarded ad failed to load'));
      pendingReward = null;
    }
  });
  attachPaidListener(ad, 'rewarded', () => currentPlacement);

  return ad;
}

interface PendingReward {
  resolve: (amount: number) => void;
  reject: (err: Error) => void;
}
let pendingReward: PendingReward | null = null;

export function initRewardedAds(): void {
  rewardedAd = createAd();
  rewardedAd.load();
}

/** Reset per-session counters. Call on session_start. */
export function resetRewardedSessionCount(): void {
  shownThisSession = 0;
  reviveShownThisSession = 0;
}

/**
 * Whether a rewarded ad can currently be offered for this placement
 * (caps not hit, ad loaded). Pass the placement for revive placements so
 * the 1/session revive cap applies; callers that omit it get the general
 * availability check.
 */
export function canShowRewarded(placement?: string): boolean {
  const verdict = checkRewardedAllowed(
    getAdSegment(),
    getAdTuning(),
    { shownThisSession, reviveShownThisSession },
    placement,
  );
  return verdict.allowed && isLoaded;
}

/**
 * Show a rewarded ad for the given placement.
 * Resolves with the reward amount.
 * Rejects if a cap is hit, no ad is loaded, or the player closes the ad
 * before earning the reward.
 */
export function showRewarded(placement: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const verdict = checkRewardedAllowed(
      getAdSegment(),
      getAdTuning(),
      { shownThisSession, reviveShownThisSession },
      placement,
    );
    if (!verdict.allowed) {
      reject(new Error(`Rewarded ad not available: ${verdict.reason}`));
      return;
    }
    if (!isLoaded || !rewardedAd) {
      reject(new Error('Rewarded ad not available: not_loaded'));
      return;
    }
    shownThisSession += 1;
    if (isRevivePlacement(placement)) reviveShownThisSession += 1;
    currentPlacement = placement;
    pendingReward = { resolve, reject };
    void recordRewardedOffered();
    rewardedAd.show().catch((e: unknown) => {
      pendingReward = null;
      currentPlacement = undefined;
      reject(e instanceof Error ? e : new Error('Rewarded show failed'));
    });
    void Analytics.adWatched(placement, 'rewarded');
  });
}
