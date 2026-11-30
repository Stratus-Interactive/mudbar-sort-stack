/**
 * Firebase Remote Config adapter (JS SDK — pure JS, no native modules).
 * Implements the RemoteConfigProvider interface from remoteConfig.ts.
 *
 * React Native note: the JS SDK has no localStorage here, so Remote
 * Config keeps values in memory — it fetches on every launch and falls
 * back to `defaultConfig` offline. That is fine for tuning: the fetch
 * happens once in initAds(), and the local defaults are the safety net.
 *
 * Fail-open: no Firebase project exists yet (Evan creates it — see
 * FIREBASE_SETUP.md §2 — and sets the EXPO_PUBLIC_FIREBASE_* env vars).
 * Until then the constructor finds no config and the provider is a
 * no-op: fetchAndActivate() returns false and every getter returns
 * null, so initRemoteConfig() falls back to DEFAULT_AD_TUNING. This
 * guard matters because getRemoteConfig() THROWS synchronously when the
 * app has no projectId (verified 2026-11-29: FirebaseError
 * installations/missing-app-config-values), and adController calls this
 * constructor outside any try/catch — without the guard, an
 * unconfigured project would break ad init entirely.
 *
 * Native path note: @react-native-firebase was evaluated and NOT used.
 * Its Expo config plugin throws at prebuild when google-services.json /
 * GoogleService-Info.plist are missing, and no Firebase project (hence
 * no config files) exists yet — installing it now would break EAS
 * builds. The JS SDK needs only env vars and no native changes.
 */
import { initializeApp, getApps } from 'firebase/app';
import {
  getRemoteConfig,
  fetchAndActivate,
  getNumber,
  getBoolean,
  getString,
  type RemoteConfig,
} from 'firebase/remote-config';
import { DEFAULT_AD_TUNING, type RemoteConfigProvider } from './remoteConfig';

export class FirebaseRemoteConfigProvider implements RemoteConfigProvider {
  private rc: RemoteConfig | null = null;

  constructor() {
    const config = {
      apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
      authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
      projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? '',
      storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '',
      messagingSenderId:
        process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
      appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '',
    };
    // No Firebase project configured yet — stay a no-op (see header).
    if (!config.apiKey || !config.projectId) return;
    const app = getApps().length > 0 ? getApps()[0]! : initializeApp(config);
    this.rc = getRemoteConfig(app);
    this.rc.settings.minimumFetchIntervalMillis = 3600000; // 1 hour
    this.rc.defaultConfig = {
      new_user_ad_free_days: DEFAULT_AD_TUNING.newUserAdFreeDays,
      interstitial_cooldown_ms_high:
        DEFAULT_AD_TUNING.interstitialCooldownMs.high,
      interstitial_cooldown_ms_standard:
        DEFAULT_AD_TUNING.interstitialCooldownMs.standard,
      interstitial_cooldown_ms_low:
        DEFAULT_AD_TUNING.interstitialCooldownMs.low,
      interstitial_session_cap_high:
        DEFAULT_AD_TUNING.interstitialSessionCap.high,
      interstitial_session_cap_standard:
        DEFAULT_AD_TUNING.interstitialSessionCap.standard,
      interstitial_session_cap_low:
        DEFAULT_AD_TUNING.interstitialSessionCap.low,
      max_rewarded_per_session: DEFAULT_AD_TUNING.maxRewardedPerSession,
      max_revive_per_session: DEFAULT_AD_TUNING.maxRevivePerSession,
      interstitial_floor_usd: DEFAULT_AD_TUNING.interstitialFloorUsd,
      interstitial_floor_min_samples:
        DEFAULT_AD_TUNING.interstitialFloorMinSamples,
      rewarded_high_floor_usd: DEFAULT_AD_TUNING.rewardedHighFloorUsd,
      banner_enabled: DEFAULT_AD_TUNING.bannerEnabled,
      experiments_json: '{}',
    };
  }

  async fetchAndActivate(): Promise<boolean> {
    if (!this.rc) return false;
    return fetchAndActivate(this.rc);
  }
  getNumber(key: string): number | null {
    return this.rc ? getNumber(this.rc, key) : null;
  }
  getBoolean(key: string): boolean | null {
    return this.rc ? getBoolean(this.rc, key) : null;
  }
  getString(key: string): string | null {
    return this.rc ? getString(this.rc, key) : null;
  }
}
