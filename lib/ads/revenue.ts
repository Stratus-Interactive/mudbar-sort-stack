/**
 * Impression-level revenue tracking.
 *
 * AdMob reports the exact paid value for every impression via the PAID
 * event (react-native-google-mobile-ads: AdEventType.PAID on the unified
 * ad listener, onPaid on BannerAd). The payload is
 * PaidEvent { currency, precision, value } where value is in currency
 * units — dollars, NOT micro-units (Android multiplies valueMicros by
 * 1e-6; iOS uses GADAdValue.value directly).
 *
 * Every paid event is:
 * 1. Stored in a rolling 7-day log (AsyncStorage) — feeds the eCPM floor
 *    in policy.ts and the observed-revenue input in segments.ts.
 * 2. Sent to PostHog as `ad_revenue` — the per-format revenue signal
 *    (per-format averages are computed in PostHog, not on-device).
 *
 * No MAX/AppLovin mediation is in use (AdMob direct only), so the MAX
 * onAdRevenuePaid path from the research does not apply here.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PaidEvent } from 'react-native-google-mobile-ads';
import { AdEventType } from 'react-native-google-mobile-ads';
import { Analytics } from '../analytics';

export type AdFormat = 'interstitial' | 'rewarded' | 'banner';

const KEY_REVENUE_LOG = '@mudbar/ad_revenue_log_v1';
const MAX_ENTRIES = 500;
const DAY_MS = 86400000;

interface RevenueEntry {
  /** ms epoch */
  t: number;
  format: AdFormat;
  /** USD value of this impression */
  v: number;
}

/** Runtime guard: the library's single-event listener type has a PAID
 * payload gap (typed undefined), so the unified listener payload is
 * validated at runtime before use. */
export function isPaidEvent(payload: unknown): payload is PaidEvent {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as Record<string, unknown>;
  return (
    typeof p.value === 'number' &&
    typeof p.currency === 'string' &&
    typeof p.precision === 'number'
  );
}

async function loadLog(): Promise<RevenueEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY_REVENUE_LOG);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RevenueEntry[];
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - 7 * DAY_MS;
    return parsed.filter(
      (e) =>
        typeof e?.t === 'number' &&
        typeof e?.v === 'number' &&
        e.t >= cutoff,
    );
  } catch {
    return [];
  }
}

async function saveLog(entries: RevenueEntry[]): Promise<void> {
  try {
    const trimmed = entries.slice(-MAX_ENTRIES);
    await AsyncStorage.setItem(KEY_REVENUE_LOG, JSON.stringify(trimmed));
  } catch {
    /* revenue logging is best-effort */
  }
}

/**
 * Record one paid impression. Called from the PAID event listeners in
 * rewarded.ts / interstitial.ts and Banner.tsx's onPaid. Fire-and-forget
 * from call sites (never await on the ad path).
 */
export async function recordPaidEvent(
  format: AdFormat,
  event: PaidEvent,
  placement?: string,
): Promise<void> {
  const valueUsd =
    event.currency === 'USD'
      ? event.value
      : event.value; // Non-USD values are rare in AdMob reporting; PostHog keeps the currency.
  const entries = await loadLog();
  entries.push({ t: Date.now(), format, v: valueUsd });
  await saveLog(entries);
  // Keep the sync policy cache current without a relaunch.
  const relevant = entries.filter((e) => e.format === format);
  const sum = relevant.reduce((acc, e) => acc + e.v, 0);
  averageCache[format] = {
    average: relevant.length > 0 ? sum / relevant.length : 0,
    samples: relevant.length,
  };
  void Analytics.adRevenue(format, valueUsd, event.currency, event.precision, placement);
}

/**
 * Total observed ad revenue over the last `days` days (USD). Used by
 * segments.ts as the observed-revenue score input.
 */
export async function getRollingRevenueUsd(days = 7): Promise<number> {
  const cutoff = Date.now() - days * DAY_MS;
  const entries = await loadLog();
  return entries.reduce((sum, e) => (e.t >= cutoff ? sum + e.v : sum), 0);
}

/** Average paid value per impression for a format over the last 7 days. */
export async function getAveragePaidValueUsd(
  format: AdFormat,
): Promise<{ average: number; samples: number }> {
  const entries = await loadLog();
  const relevant = entries.filter((e) => e.format === format);
  if (relevant.length === 0) return { average: 0, samples: 0 };
  const sum = relevant.reduce((acc, e) => acc + e.v, 0);
  return { average: sum / relevant.length, samples: relevant.length };
}

/**
 * Attach a PAID listener to a full-screen ad object (RewardedAd /
 * InterstitialAd). Returns nothing; the listener lives for the ad's
 * lifetime (ads are recreated on every load, so no leak).
 *
 * The ad parameter is `unknown` on purpose: the library's unified-listener
 * type is `addAdEventsListener<T extends never>` and its single-event
 * PAID payload is typed `undefined` — both gaps in the shipped types.
 * The cast below is safe at runtime (the method exists on every ad
 * object) and the payload is validated by isPaidEvent() before use.
 */
export function attachPaidListener(
  ad: unknown,
  format: AdFormat,
  getPlacement: () => string | undefined,
): void {
  const target = ad as {
    addAdEventsListener: (
      listener: (event: { type: AdEventType; payload: unknown }) => void,
    ) => () => void;
  };
  target.addAdEventsListener((event) => {
    if (event.type === AdEventType.PAID && isPaidEvent(event.payload)) {
      void recordPaidEvent(format, event.payload, getPlacement());
    }
  });
}

/** In-memory cache of rolling averages so the policy check stays sync. */
const averageCache: Record<
  AdFormat,
  { average: number; samples: number }
> = {
  interstitial: { average: 0, samples: 0 },
  rewarded: { average: 0, samples: 0 },
  banner: { average: 0, samples: 0 },
};

/** Refresh the in-memory averages from storage. Call once at ad init. */
export async function refreshRevenueCache(): Promise<void> {
  const entries = await loadLog();
  for (const format of Object.keys(averageCache) as AdFormat[]) {
    const relevant = entries.filter((e) => e.format === format);
    const sum = relevant.reduce((acc, e) => acc + e.v, 0);
    averageCache[format] = {
      average: relevant.length > 0 ? sum / relevant.length : 0,
      samples: relevant.length,
    };
  }
}

/** Sync read of the cached rolling 7-day average for a format. */
export function getCachedAveragePaidValueUsd(
  format: AdFormat,
): { average: number; samples: number } {
  return averageCache[format];
}

/** Test-only: clear the revenue log. */
export async function __clearRevenueLogForTests(): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY_REVENUE_LOG);
  } catch {
    /* ignore */
  }
}
