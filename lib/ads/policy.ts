/**
 * Ad policy — pure gating functions. No state, no I/O, so every rule is
 * unit-testable in isolation. The format modules (rewarded.ts,
 * interstitial.ts) call these and act on the verdict; they never
 * re-implement the rules.
 *
 * Rules (from the Block Blast research, adapted for an indie portfolio):
 * - Payers (Remove Ads owned) see no ads at all.
 * - New users get an ad-free window (default 7 days) — interstitials only;
 *   banners already only exist on menus.
 * - Interstitials: per-segment cooldown (45s high / 60s standard / 120s
 *   low) + per-session cap (12 / 8 / 4). Never after a fail — that rule
 *   lives in the call sites (they only call at natural breaks).
 * - eCPM floor: skip interstitials when the rolling 7-day average paid
 *   value per interstitial impression is below the floor AND enough
 *   samples exist. With no data yet the floor does nothing (fail-open).
 * - Rewarded: max 2/session (opt-in, player-initiated). Revive
 *   placements are capped at 1/session — a revive is a second chance,
 *   not a loop.
 */

import type { AdTuningParams } from './remoteConfig';
import type { AdSegment, AdValueTier } from './segments';

export interface InterstitialState {
  lastShownAtMs: number;
  shownThisSession: number;
  /** Rolling 7-day average paid value per interstitial impression (USD). */
  averagePaidValueUsd: number;
  /** Paid interstitial samples behind that average. */
  paidSamples: number;
}

export interface RewardedState {
  shownThisSession: number;
  reviveShownThisSession: number;
}

export interface PolicyVerdict {
  allowed: boolean;
  /** Stable reason code for logs/analytics (e.g. 'cooldown', 'payer'). */
  reason: string;
}

/** Revive placements — the rewarded offer shown at a failure. */
export const REVIVE_PLACEMENTS = new Set(['revive', 'continue', 'gameover_continue']);

export function isRevivePlacement(placement: string): boolean {
  return REVIVE_PLACEMENTS.has(placement);
}

export function getInterstitialCooldownMs(
  tier: AdValueTier,
  tuning: AdTuningParams,
): number {
  return tuning.interstitialCooldownMs[tier];
}

export function getInterstitialSessionCap(
  tier: AdValueTier,
  tuning: AdTuningParams,
): number {
  return tuning.interstitialSessionCap[tier];
}

export function checkInterstitialAllowed(
  segment: AdSegment,
  tuning: AdTuningParams,
  state: InterstitialState,
  nowMs = Date.now(),
): PolicyVerdict {
  if (segment.isPayer) return { allowed: false, reason: 'payer' };
  if (segment.isNew) return { allowed: false, reason: 'new_user' };
  const cooldown = getInterstitialCooldownMs(segment.tier, tuning);
  if (nowMs - state.lastShownAtMs < cooldown) {
    return { allowed: false, reason: 'cooldown' };
  }
  if (state.shownThisSession >= getInterstitialSessionCap(segment.tier, tuning)) {
    return { allowed: false, reason: 'session_cap' };
  }
  if (
    tuning.interstitialFloorUsd > 0 &&
    state.paidSamples >= tuning.interstitialFloorMinSamples &&
    state.averagePaidValueUsd < tuning.interstitialFloorUsd
  ) {
    return { allowed: false, reason: 'below_floor' };
  }
  return { allowed: true, reason: 'ok' };
}

export function checkRewardedAllowed(
  segment: AdSegment,
  tuning: AdTuningParams,
  state: RewardedState,
  placement?: string,
): PolicyVerdict {
  if (segment.isPayer) return { allowed: false, reason: 'payer' };
  if (state.shownThisSession >= tuning.maxRewardedPerSession) {
    return { allowed: false, reason: 'session_cap' };
  }
  if (
    placement &&
    isRevivePlacement(placement) &&
    state.reviveShownThisSession >= tuning.maxRevivePerSession
  ) {
    return { allowed: false, reason: 'revive_cap' };
  }
  return { allowed: true, reason: 'ok' };
}
