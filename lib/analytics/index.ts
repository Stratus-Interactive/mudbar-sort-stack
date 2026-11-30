/**
 * Analytics via PostHog.
 * Standardized events across all MudBar titles enable portfolio-level
 * LTV comparison — the same event names and property shapes everywhere.
 */
import { PostHog } from 'posthog-react-native';
import { CONFIG } from '../config';
import { getPlayerId } from '../crosspromo/playerId';

let posthog: PostHog | null = null;
let initialized = false;

export function initAnalytics(): void {
  if (initialized) return;
  initialized = true;
  if (!CONFIG.posthogKey) {
    console.log('[analytics] No PostHog key — running in no-op mode');
    return;
  }
  posthog = new PostHog(CONFIG.posthogKey, {
    host: 'https://us.i.posthog.com',
  });
}

/** Base properties attached to every event. */
async function baseProps(): Promise<Record<string, string>> {
  return {
    game: CONFIG.slug,
    player_id: await getPlayerId(),
  };
}

export async function track(
  event: string,
  props: Record<string, string | number | boolean> = {},
): Promise<void> {
  if (!posthog) return;
  try {
    posthog.capture(event, { ...(await baseProps()), ...props });
  } catch (e) {
    console.warn('[analytics] capture failed', e);
  }
}

// ── Standardized portfolio events ──────────────────────────────────

export const Analytics = {
  sessionStart: () => track('session_start'),
  levelComplete: (level: number, score: number) =>
    track('level_complete', { level, score }),
  levelFailed: (level: number, score: number) =>
    track('level_failed', { level, score }),
  adWatched: (placement: string, adType: 'rewarded' | 'interstitial' | 'banner') =>
    track('ad_watched', { placement, ad_type: adType }),
  /** Impression-level revenue: one event per paid ad impression (USD). */
  adRevenue: (
    format: 'rewarded' | 'interstitial' | 'banner',
    valueUsd: number,
    currency: string,
    precision: number,
    placement = '',
  ) =>
    track('ad_revenue', {
      format,
      value_usd: valueUsd,
      currency,
      precision,
      placement,
    }),
  /** Player ad segment assigned at session start. */
  adSegment: (segment: {
    tier: string;
    isNew: boolean;
    isPayer: boolean;
    geoTier: string;
    deviceTier: string;
    rewardedProfile: string;
    sessions: number;
    score: number;
  }) =>
    track('ad_segment', {
      tier: segment.tier,
      is_new: segment.isNew,
      is_payer: segment.isPayer,
      geo_tier: segment.geoTier,
      device_tier: segment.deviceTier,
      rewarded_profile: segment.rewardedProfile,
      sessions: segment.sessions,
      score: segment.score,
    }),
  /** A/B test exposure — fire once when a variant actually affects play. */
  experimentExposed: (experiment: string, variant: string) =>
    track('experiment_exposed', { experiment, variant }),
  iapViewed: (productId: string) => track('iap_viewed', { product_id: productId }),
  iapPurchased: (productId: string, priceUsd: number) =>
    track('iap_purchased', { product_id: productId, price_usd: priceUsd }),
  crossPromoTap: (targetGame: string) =>
    track('cross_promo_tap', { target_game: targetGame }),
  dailyRewardClaimed: (day: number, streak: number) =>
    track('daily_reward_claimed', { day, streak }),
  gameOver: (score: number, best: number) =>
    track('game_over', { score, best }),
};
