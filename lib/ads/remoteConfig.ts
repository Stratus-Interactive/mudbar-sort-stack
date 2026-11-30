/**
 * Remote Config for ad tuning + A/B testing.
 *
 * Two providers, one interface:
 * - LocalDefaultsProvider (fallback): returns the defaults below. No
 *   network, no account, no new dependency. Tuning is done by editing the
 *   defaults in this file and shipping an app update.
 * - FirebaseRemoteConfigProvider (active): reads the same parameters from
 *   Firebase Remote Config, so tuning + A/B tests can ship without an app
 *   update. The adapter is lib/ads/firebaseRemoteConfig.ts (JS SDK — see
 *   FIREBASE_SETUP.md). Until Evan creates the Firebase project and sets
 *   the EXPO_PUBLIC_FIREBASE_* env vars, the provider is a no-op and the
 *   local defaults stay in effect — see the adapter's header comment.
 *
 * Parameter keys are snake_case in Remote Config; the local defaults are
 * the single source of truth for the schema. Firebase A/B Testing caps at
 * 24 concurrent experiments per project (portfolio-wide) — budget them.
 */

import { Analytics } from '../analytics';

export interface AdTuningParams {
  /** Days after install with zero interstitials (banner only). */
  newUserAdFreeDays: number;
  /** Min ms between interstitials, per value tier. */
  interstitialCooldownMs: { high: number; standard: number; low: number };
  /** Max interstitials per session, per value tier. */
  interstitialSessionCap: { high: number; standard: number; low: number };
  /** Max rewarded ads per session (all tiers; rewarded is opt-in). */
  maxRewardedPerSession: number;
  /** Max rewarded revives per session (all tiers). */
  maxRevivePerSession: number;
  /** Skip interstitials when the rolling 7-day average paid value per
   * interstitial impression is below this (USD), once enough samples
   * exist. 0 disables the floor. */
  interstitialFloorUsd: number;
  /** Min paid interstitial samples before the floor applies. */
  interstitialFloorMinSamples: number;
  /** Target floor for the optional high-floor rewarded unit (USD per
   * impression). Informational unless the AdMob console unit exists and
   * EXPO_PUBLIC_ADMOB_REWARDED_HIGH_FLOOR_ID is set. */
  rewardedHighFloorUsd: number;
  /** Master banner switch. */
  bannerEnabled: boolean;
  /** Experiment variant assignments, e.g. { interstitial_delay: 'b' }.
   * Read via getExperimentVariant(); 'control' when absent. */
  experiments: Record<string, string>;
}

export const DEFAULT_AD_TUNING: AdTuningParams = {
  newUserAdFreeDays: 7,
  interstitialCooldownMs: { high: 45_000, standard: 60_000, low: 120_000 },
  interstitialSessionCap: { high: 12, standard: 8, low: 4 },
  maxRewardedPerSession: 2,
  maxRevivePerSession: 1,
  interstitialFloorUsd: 0.002,
  interstitialFloorMinSamples: 5,
  rewardedHighFloorUsd: 0.02,
  bannerEnabled: true,
  experiments: {},
};

/** Remote Config keys (snake_case) for the Firebase console. */
export const REMOTE_CONFIG_KEYS = [
  'new_user_ad_free_days',
  'interstitial_cooldown_ms_high',
  'interstitial_cooldown_ms_standard',
  'interstitial_cooldown_ms_low',
  'interstitial_session_cap_high',
  'interstitial_session_cap_standard',
  'interstitial_session_cap_low',
  'max_rewarded_per_session',
  'max_revive_per_session',
  'interstitial_floor_usd',
  'interstitial_floor_min_samples',
  'rewarded_high_floor_usd',
  'banner_enabled',
] as const;

/** Minimal provider interface. A Firebase adapter implements this. */
export interface RemoteConfigProvider {
  /** Fetch remote values and activate them. Returns true if values changed. */
  fetchAndActivate(): Promise<boolean>;
  getNumber(key: string): number | null;
  getBoolean(key: string): boolean | null;
  getString(key: string): string | null;
}

/** Local defaults — the only provider wired in today. */
class LocalDefaultsProvider implements RemoteConfigProvider {
  async fetchAndActivate(): Promise<boolean> {
    return false; // nothing remote to fetch; defaults are already active
  }
  getNumber(key: string): number | null {
    const flat = flattenTuning(DEFAULT_AD_TUNING);
    return typeof flat[key] === 'number' ? (flat[key] as number) : null;
  }
  getBoolean(key: string): boolean | null {
    const flat = flattenTuning(DEFAULT_AD_TUNING);
    return typeof flat[key] === 'boolean' ? (flat[key] as boolean) : null;
  }
  getString(key: string): string | null {
    return null; // no string params except experiments (handled locally)
  }
}

type FlatTuning = Record<string, number | boolean>;

function flattenTuning(p: AdTuningParams): FlatTuning {
  return {
    new_user_ad_free_days: p.newUserAdFreeDays,
    interstitial_cooldown_ms_high: p.interstitialCooldownMs.high,
    interstitial_cooldown_ms_standard: p.interstitialCooldownMs.standard,
    interstitial_cooldown_ms_low: p.interstitialCooldownMs.low,
    interstitial_session_cap_high: p.interstitialSessionCap.high,
    interstitial_session_cap_standard: p.interstitialSessionCap.standard,
    interstitial_session_cap_low: p.interstitialSessionCap.low,
    max_rewarded_per_session: p.maxRewardedPerSession,
    max_revive_per_session: p.maxRevivePerSession,
    interstitial_floor_usd: p.interstitialFloorUsd,
    interstitial_floor_min_samples: p.interstitialFloorMinSamples,
    rewarded_high_floor_usd: p.rewardedHighFloorUsd,
    banner_enabled: p.bannerEnabled,
  };
}

let current: AdTuningParams = { ...DEFAULT_AD_TUNING };
let provider: RemoteConfigProvider = new LocalDefaultsProvider();
let initialized = false;

/**
 * Initialize Remote Config. Called once from adController.initAds().
 * Pass a Firebase provider (see FIREBASE_SETUP.md) to go remote; with no
 * argument the local defaults stay active.
 */
export async function initRemoteConfig(
  customProvider?: RemoteConfigProvider,
): Promise<AdTuningParams> {
  if (initialized) return current;
  initialized = true;
  if (customProvider) provider = customProvider;
  try {
    await provider.fetchAndActivate();
    current = readParams(provider);
  } catch (e) {
    console.warn('[remote-config] fetch failed, using defaults', e);
    current = { ...DEFAULT_AD_TUNING };
  }
  return current;
}

/** Current effective tuning. Safe to call before init (returns defaults). */
export function getAdTuning(): AdTuningParams {
  return current;
}

function readParams(p: RemoteConfigProvider): AdTuningParams {
  const num = (key: string, fallback: number): number => {
    const v = p.getNumber(key);
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };
  const bool = (key: string, fallback: boolean): boolean => {
    const v = p.getBoolean(key);
    return typeof v === 'boolean' ? v : fallback;
  };
  return {
    newUserAdFreeDays: num('new_user_ad_free_days', DEFAULT_AD_TUNING.newUserAdFreeDays),
    interstitialCooldownMs: {
      high: num('interstitial_cooldown_ms_high', DEFAULT_AD_TUNING.interstitialCooldownMs.high),
      standard: num(
        'interstitial_cooldown_ms_standard',
        DEFAULT_AD_TUNING.interstitialCooldownMs.standard,
      ),
      low: num('interstitial_cooldown_ms_low', DEFAULT_AD_TUNING.interstitialCooldownMs.low),
    },
    interstitialSessionCap: {
      high: num('interstitial_session_cap_high', DEFAULT_AD_TUNING.interstitialSessionCap.high),
      standard: num(
        'interstitial_session_cap_standard',
        DEFAULT_AD_TUNING.interstitialSessionCap.standard,
      ),
      low: num('interstitial_session_cap_low', DEFAULT_AD_TUNING.interstitialSessionCap.low),
    },
    maxRewardedPerSession: num(
      'max_rewarded_per_session',
      DEFAULT_AD_TUNING.maxRewardedPerSession,
    ),
    maxRevivePerSession: num(
      'max_revive_per_session',
      DEFAULT_AD_TUNING.maxRevivePerSession,
    ),
    interstitialFloorUsd: num(
      'interstitial_floor_usd',
      DEFAULT_AD_TUNING.interstitialFloorUsd,
    ),
    interstitialFloorMinSamples: num(
      'interstitial_floor_min_samples',
      DEFAULT_AD_TUNING.interstitialFloorMinSamples,
    ),
    rewardedHighFloorUsd: num(
      'rewarded_high_floor_usd',
      DEFAULT_AD_TUNING.rewardedHighFloorUsd,
    ),
    bannerEnabled: bool('banner_enabled', DEFAULT_AD_TUNING.bannerEnabled),
    // Experiments arrive as one JSON string param, e.g.
    // experiments_json = {"interstitial_delay": "b"}. The local provider
    // has none, so everyone is 'control' until Firebase is wired in.
    experiments: readExperiments(p),
  };
}

function readExperiments(p: RemoteConfigProvider): Record<string, string> {
  const raw = p.getString('experiments_json');
  if (!raw) return { ...DEFAULT_AD_TUNING.experiments };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') out[k] = v;
      }
      return out;
    }
  } catch {
    /* malformed JSON — fall back to control for every experiment */
  }
  return { ...DEFAULT_AD_TUNING.experiments };
}

/**
 * Variant for an A/B test, e.g. getExperimentVariant('interstitial_delay').
 * Returns 'control' when the experiment isn't assigned. Call
 * trackExperimentExposure() once when the variant actually affects the
 * player, so results aren't polluted by unexposed users.
 */
export function getExperimentVariant(experimentId: string): string {
  return current.experiments[experimentId] ?? 'control';
}

/** Record that the player was actually exposed to a variant. */
export function trackExperimentExposure(experimentId: string): void {
  void Analytics.experimentExposed(
    experimentId,
    getExperimentVariant(experimentId),
  );
}

/** Test-only: reset module state so init can run again. */
export function __resetRemoteConfigForTests(): void {
  current = { ...DEFAULT_AD_TUNING };
  provider = new LocalDefaultsProvider();
  initialized = false;
}
