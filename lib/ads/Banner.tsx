/**
 * Banner ad component.
 * Rule: menus and shop screens ONLY — never during gameplay.
 * Small money, zero friction. Ketchapp-clean: banners never overlap
 * interactive elements.
 *
 * Revenue: every banner impression reports its paid value via onPaid
 * (see lib/ads/revenue.ts). The banner can be switched off remotely
 * via Remote Config (banner_enabled).
 */
import React from 'react';
import { View, StyleSheet } from 'react-native';
import { BannerAd, BannerAdSize } from 'react-native-google-mobile-ads';
import { AD_UNITS } from './config';
import { getAdTuning } from './remoteConfig';
import { recordPaidEvent } from './revenue';

export function AdBanner(): React.JSX.Element | null {
  if (!getAdTuning().bannerEnabled) return null;
  return (
    <View style={styles.container}>
      <BannerAd
        unitId={AD_UNITS.banner}
        size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
        requestOptions={{ requestNonPersonalizedAdsOnly: true }}
        onPaid={(event) => {
          void recordPaidEvent('banner', event);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
