/**
 * Player segmentation — simple, rule-based, on-device only.
 *
 * Inputs (no new dependencies, no server, no per-user ML):
 * - Install age + session count: reused from the retention module's keys
 *   (@mudbar/install_date, @mudbar/session_count — written by
 *   lib/retention/reviewPrompt.initReviewPrompt on every launch).
 * - Payer status: RevenueCat remove-ads ownership (hasRemoveAds).
 * - Geo tier: region from the device locale (Intl), grouped by rough
 *   AdMob eCPM bands. No location permission, no IP lookup.
 * - Device tier: expo-device totalMemory (6GB+ high, 3GB+ mid, else low).
 * - Ad behaviour: rewarded offered/completed counts, rolling 7-day
 *   observed ad revenue (see revenue.ts).
 *
 * Output is one of three value tiers: 'high' | 'standard' | 'low', plus
 * isNew (inside the ad-free window) and isPayer flags. The tier drives
 * interstitial cooldowns + session caps in policy.ts.
 *
 * Scores: geo 0–3, device −1..1, rewarded −1..3, observed revenue 0–2,
 * sessions 0–1, install age 0–1. >= 7 high, 4–6 standard, <= 3 low.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { totalMemory } from 'expo-device';
import { hasRemoveAds } from '../iap';
import { getRollingRevenueUsd } from './revenue';

const KEY_INSTALL_DATE = '@mudbar/install_date';
const KEY_SESSION_COUNT = '@mudbar/session_count';
const KEY_AD_PROFILE = '@mudbar/ad_profile_v1';

export type AdValueTier = 'high' | 'standard' | 'low';

export type GeoTier = 'high' | 'mid' | 'low';

export type DeviceTier = 'high' | 'mid' | 'low';

export type RewardedProfile = 'completer' | 'watcher' | 'never' | 'unknown';

export interface AdSegment {
  tier: AdValueTier;
  /** Inside the new-user ad-free window (no interstitials yet). */
  isNew: boolean;
  isPayer: boolean;
  geoTier: GeoTier;
  deviceTier: DeviceTier;
  rewardedProfile: RewardedProfile;
  sessionCount: number;
  installAgeDays: number;
  score: number;
}

interface AdProfile {
  rewardedOffered: number;
  rewardedCompleted: number;
}

/** Rough AdMob eCPM bands by region (ISO 3166-1 alpha-2). */
const GEO_HIGH = new Set([
  'US', 'CA', 'GB', 'AU', 'NZ', 'JP', 'KR', 'CH', 'NO', 'DK', 'SE', 'FI',
  'NL', 'DE', 'FR', 'IE', 'AT', 'BE', 'LU', 'SG', 'HK', 'TW', 'IL', 'AE',
  'SA', 'QA', 'KW',
]);

const GEO_LOW = new Set([
  'IN', 'BR', 'ID', 'PH', 'VN', 'TH', 'MX', 'PK', 'NG', 'EG', 'KE', 'UA',
  'TR', 'AR', 'CO', 'PE', 'CL', 'ZA', 'BD', 'MM', 'KH', 'LK', 'NP', 'DZ',
  'MA', 'TN', 'IQ', 'IR', 'AF', 'ET', 'GH', 'TZ', 'UG', 'ZM', 'CM', 'SN',
  'AO', 'MZ',
]);

export function geoTierForRegion(region: string | null | undefined): GeoTier {
  if (!region) return 'mid';
  const code = region.toUpperCase();
  if (GEO_HIGH.has(code)) return 'high';
  if (GEO_LOW.has(code)) return 'low';
  return 'mid';
}

/** Region from the device locale (e.g. 'en-US' -> 'US'). No permission needed. */
export function deviceRegion(): string | null {
  try {
    const locale = new Intl.DateTimeFormat().resolvedOptions().locale;
    const parts = locale.split('-');
    const region = parts[parts.length - 1];
    return region && region.length === 2 ? region : null;
  } catch {
    return null;
  }
}

export function deviceTierForMemory(totalMemoryBytes: number | null): DeviceTier {
  if (totalMemoryBytes == null) return 'mid';
  if (totalMemoryBytes >= 6 * 1024 ** 3) return 'high';
  if (totalMemoryBytes >= 3 * 1024 ** 3) return 'mid';
  return 'low';
}

export function rewardedProfileForCounts(
  offered: number,
  completed: number,
): RewardedProfile {
  if (offered === 0) return 'unknown';
  if (completed === 0) return 'never';
  if (completed >= 5 && completed / offered >= 0.5) return 'completer';
  return 'watcher';
}

export function scoreSegment(input: {
  geoTier: GeoTier;
  deviceTier: DeviceTier;
  rewardedProfile: RewardedProfile;
  revenue7dUsd: number;
  sessionCount: number;
  installAgeDays: number;
}): { tier: AdValueTier; score: number } {
  const geo = input.geoTier === 'high' ? 3 : input.geoTier === 'mid' ? 2 : 0;
  const device =
    input.deviceTier === 'high' ? 1 : input.deviceTier === 'low' ? -1 : 0;
  const rewarded =
    input.rewardedProfile === 'completer'
      ? 3
      : input.rewardedProfile === 'watcher'
        ? 1
        : input.rewardedProfile === 'never'
          ? -1
          : 0;
  const revenue =
    input.revenue7dUsd > 0.1 ? 2 : input.revenue7dUsd > 0.02 ? 1 : 0;
  const sessions = input.sessionCount >= 10 ? 1 : 0;
  const age = input.installAgeDays >= 30 ? 1 : 0;
  const score = geo + device + rewarded + revenue + sessions + age;
  const tier: AdValueTier = score >= 7 ? 'high' : score >= 4 ? 'standard' : 'low';
  return { tier, score };
}

let current: AdSegment | null = null;

async function loadProfile(): Promise<AdProfile> {
  try {
    const raw = await AsyncStorage.getItem(KEY_AD_PROFILE);
    if (!raw) return { rewardedOffered: 0, rewardedCompleted: 0 };
    const parsed = JSON.parse(raw) as Partial<AdProfile>;
    return {
      rewardedOffered: parsed.rewardedOffered ?? 0,
      rewardedCompleted: parsed.rewardedCompleted ?? 0,
    };
  } catch {
    return { rewardedOffered: 0, rewardedCompleted: 0 };
  }
}

async function saveProfile(profile: AdProfile): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY_AD_PROFILE, JSON.stringify(profile));
  } catch {
    /* persistence is best-effort; segment degrades gracefully */
  }
}

/** Record that a rewarded ad was offered (shown, regardless of outcome). */
export async function recordRewardedOffered(): Promise<void> {
  const profile = await loadProfile();
  profile.rewardedOffered += 1;
  await saveProfile(profile);
  if (current) {
    current.rewardedProfile = rewardedProfileForCounts(
      profile.rewardedOffered,
      profile.rewardedCompleted,
    );
  }
}

/** Record that a rewarded ad was completed (reward earned). */
export async function recordRewardedCompleted(): Promise<void> {
  const profile = await loadProfile();
  profile.rewardedCompleted += 1;
  await saveProfile(profile);
  if (current) {
    current.rewardedProfile = rewardedProfileForCounts(
      profile.rewardedOffered,
      profile.rewardedCompleted,
    );
  }
}

/**
 * Compute the player's segment. Called once from adController.initAds().
 * Recomputes from stored state every launch, so the tier follows the
 * player as they play, pay, or watch ads. Falls back to 'low' on any
 * failure — never blocks ad init.
 */
export async function initSegments(newUserAdFreeDays = 7): Promise<AdSegment> {
  const fallback: AdSegment = {
    tier: 'low',
    isNew: true,
    isPayer: false,
    geoTier: 'mid',
    deviceTier: 'mid',
    rewardedProfile: 'unknown',
    sessionCount: 0,
    installAgeDays: 0,
    score: 0,
  };
  try {
    const [installRaw, sessionsRaw, profile, isPayer, revenue7dUsd] =
      await Promise.all([
        AsyncStorage.getItem(KEY_INSTALL_DATE),
        AsyncStorage.getItem(KEY_SESSION_COUNT),
        loadProfile(),
        hasRemoveAds().catch(() => false),
        getRollingRevenueUsd(7),
      ]);
    const installDate = installRaw ? parseInt(installRaw, 10) : Date.now();
    const installAgeDays = Math.max(
      0,
      Math.floor((Date.now() - installDate) / 86400000),
    );
    const sessionCount = parseInt(sessionsRaw ?? '0', 10) || 0;
    const geoTier = geoTierForRegion(deviceRegion());
    const deviceTier = deviceTierForMemory(totalMemory);
    const rewardedProfile = rewardedProfileForCounts(
      profile.rewardedOffered,
      profile.rewardedCompleted,
    );
    const { tier, score } = scoreSegment({
      geoTier,
      deviceTier,
      rewardedProfile,
      revenue7dUsd,
      sessionCount,
      installAgeDays,
    });
    current = {
      tier,
      isNew: installAgeDays < newUserAdFreeDays,
      isPayer,
      geoTier,
      deviceTier,
      rewardedProfile,
      sessionCount,
      installAgeDays,
      score,
    };
    return current;
  } catch {
    current = fallback;
    return current;
  }
}

/** Current segment (falls back to a safe default before init). */
export function getAdSegment(): AdSegment {
  return (
    current ?? {
      tier: 'low',
      isNew: true,
      isPayer: false,
      geoTier: 'mid',
      deviceTier: 'mid',
      rewardedProfile: 'unknown',
      sessionCount: 0,
      installAgeDays: 0,
      score: 0,
    }
  );
}

/** Test-only: reset module state so init can run again. */
export function __resetSegmentsForTests(): void {
  current = null;
}
