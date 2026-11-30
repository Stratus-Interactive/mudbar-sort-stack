# Firebase Remote Config — setup guide

Status: **wired in.** The adapter (`lib/ads/firebaseRemoteConfig.ts`,
pure-JS `firebase` SDK) is compiled into the app and adController passes
it to `initRemoteConfig()`. Until Evan completes §2 (create the project)
and §3 (set the EAS secrets), the provider is a no-op and the app runs
on local defaults (`lib/ads/remoteConfig.ts` → `DEFAULT_AD_TUNING`) —
every ad feature works without Firebase. Once the env vars are set, the
next launch fetches remote values; no code change is needed.

## 1. The blocker — resolved 2026-11-29

Two install attempts on 2026-11-29 both failed with npm `ERESOLVE`:
the tree pinned `react@19.2.0` while expo-router had already pulled in
`react-dom@19.3.1`, which requires `react@19.3.1` as a peer — so any new
package install failed. Fix applied the same day (Evan's call):
**upgraded React to 19.3.1** across the template + all five games
(`@types/react` to ~19.3.3; `react`/`@types/react` added to
`expo.install.exclude` so `expo install --fix` can't revert the
upgrade). The tree resolved immediately afterwards and `firebase`
(JS SDK, v13.4.0) installed cleanly.

Native path evaluated and NOT used: `@react-native-firebase/app`'s Expo
config plugin throws at prebuild when `google-services.json` /
`GoogleService-Info.plist` are missing, and no Firebase project (hence
no config files) exists yet — installing it now would break EAS builds.
The JS SDK needs only env vars and no native changes, which is why the
recipe below uses it.

## 2. Create the Firebase project (Evan — ~15 min, no code)

1. https://console.firebase.google.com → Add project → name it
   `mudbar-games` (or reuse an existing project).
2. No Google Analytics needed for Remote Config alone (enable it if you
   want Firebase A/B Testing reporting — recommended).
3. Add a **Web app** (</> icon) — the JS SDK path, not iOS/Android apps.
   Web config is passed as env vars, so there are no
   `google-services.json` / `GoogleService-Info.plist` files to manage
   and no native build changes.
4. In the Firebase console → Remote Config, create the parameters below
   (name → type → default). The defaults mirror `DEFAULT_AD_TUNING`.

| Parameter | Type | Default |
|---|---|---|
| `new_user_ad_free_days` | Number | 7 |
| `interstitial_cooldown_ms_high` | Number | 45000 |
| `interstitial_cooldown_ms_standard` | Number | 60000 |
| `interstitial_cooldown_ms_low` | Number | 120000 |
| `interstitial_session_cap_high` | Number | 12 |
| `interstitial_session_cap_standard` | Number | 8 |
| `interstitial_session_cap_low` | Number | 4 |
| `max_rewarded_per_session` | Number | 2 |
| `max_revive_per_session` | Number | 1 |
| `interstitial_floor_usd` | Number | 0.002 |
| `interstitial_floor_min_samples` | Number | 5 |
| `rewarded_high_floor_usd` | Number | 0.02 |
| `banner_enabled` | Boolean | true |
| `experiments_json` | String | `{}` |

5. Publish the config.

## 3. Env vars (EAS secrets, per game)

```
EXPO_PUBLIC_FIREBASE_API_KEY=...
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=....firebaseapp.com
EXPO_PUBLIC_FIREBASE_PROJECT_ID=...
EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET=....appspot.com
EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
EXPO_PUBLIC_FIREBASE_APP_ID=1:...:web:...
```

These are public web-config values (not secrets in the credential sense),
but keep them in EAS secrets anyway so they don't live in the repo.

## 4. Install the SDK + add the adapter

```bash
npx expo install firebase  # done 2026-11-29 — firebase@^13.4.0
```

`lib/ads/firebaseRemoteConfig.ts` already exists (created 2026-11-29,
following the code below with one addition: a constructor guard — when
no `EXPO_PUBLIC_FIREBASE_API_KEY` / `PROJECT_ID` is set, the provider is
a no-op instead of calling `getRemoteConfig()`, which throws
synchronously without a projectId; see the file's header comment).

```ts
/**
 * Firebase Remote Config adapter (JS SDK — pure JS, no native modules).
 * Implements the RemoteConfigProvider interface from remoteConfig.ts.
 *
 * React Native note: the JS SDK has no localStorage here, so Remote
 * Config keeps values in memory — it fetches on every launch and falls
 * back to `defaultConfig` offline. That is fine for tuning: the fetch
 * happens once in initAds(), and the local defaults are the safety net.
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
  private rc: RemoteConfig;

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
    return fetchAndActivate(this.rc);
  }
  getNumber(key: string): number | null {
    return getNumber(this.rc, key);
  }
  getBoolean(key: string): boolean | null {
    return getBoolean(this.rc, key);
  }
  getString(key: string): string | null {
    return getString(this.rc, key);
  }
}
```

## 5. Wire it in (one line)

Done 2026-11-29 — `lib/ads/adController.ts` already passes
`new FirebaseRemoteConfigProvider()` to `initRemoteConfig()`:

```ts
import { FirebaseRemoteConfigProvider } from './firebaseRemoteConfig';
// ...
const tuning = await initRemoteConfig(new FirebaseRemoteConfigProvider());
```

Then mirror `lib/ads/` into all five games (same as any template change)
and run `npx tsc --noEmit` + `npx expo lint` in each.

## 6. A/B testing

- Firebase A/B Testing caps at **24 concurrent experiments per project**,
  portfolio-wide — budget them across the five games, don't burn one
  per game per idea.
- Create an experiment in the Firebase console targeting a Remote Config
  parameter (or a variant in `experiments_json`).
- In game code, read the variant with `getExperimentVariant('my_test')`
  and call `trackExperimentExposure('my_test')` **once**, at the moment
  the variant actually changes what the player sees — unexposed users
  must not count, or the results are garbage.
- Variants are strings: `'control'` is the default when nothing is
  assigned.

## 7. Rollback

Delete the provider argument in step 5 (back to `initRemoteConfig()`)
and the app returns to local defaults. No Firebase project changes
needed. The adapter file can stay in the repo, unused.
