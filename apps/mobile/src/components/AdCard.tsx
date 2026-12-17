/** An advertisement between stories: clearly marked, counted once when seen, opens the advertiser's link on tap. */
import React, { useEffect, useRef } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { T } from './ui';
import { useTheme } from '../theme';
import { useSettings } from '../store/settings';

export interface Ad { id: string; advertiser: string; imageUrl: string; linkUrl: string | null; cta: string | null }

/** Running ads for the reader's places (refreshed every 10 minutes). */
export function useAds() {
  const placeIds = useSettings((s) => s.places.map((p) => p.id).join(','));
  return useQuery({
    queryKey: ['ads', placeIds],
    queryFn: () => api<Ad[]>(`/ads${placeIds ? `?locationIds=${placeIds}` : ''}`),
    staleTime: 10 * 60_000,
  });
}

/** Mix one ad after every `every` stories. */
export function withAds<T>(items: T[], ads: Ad[] | undefined, every = 5): (T | { ad: Ad; key: string })[] {
  if (!ads?.length) return items;
  const out: (T | { ad: Ad; key: string })[] = [];
  items.forEach((it, i) => {
    out.push(it);
    if ((i + 1) % every === 0) { const n = (i + 1) / every - 1; out.push({ ad: ads[n % ads.length], key: `ad-${n}` }); }
  });
  return out;
}
export const isAd = (x: any): x is { ad: Ad; key: string } => !!x && typeof x === 'object' && 'ad' in x && 'key' in x;

export function AdCard({ ad, height, live = true }: { ad: Ad; height?: number; live?: boolean }) {
  const th = useTheme();
  const te = useSettings((s) => s.language) === 'te';
  const counted = useRef(false);
  useEffect(() => {
    if (live && !counted.current) { counted.current = true; api(`/ads/${ad.id}/view`, { method: 'POST' }).catch(() => undefined); }
  }, [live, ad.id]);
  const open = () => {
    if (!ad.linkUrl) return;
    api(`/ads/${ad.id}/click`, { method: 'POST' }).catch(() => undefined);
    Linking.openURL(ad.linkUrl).catch(() => undefined);
  };
  const full = !!height;
  const icon = ad.linkUrl?.startsWith('https://wa.me') ? 'logo-whatsapp' : ad.linkUrl?.startsWith('tel:') ? 'call' : 'open-outline';
  return (
    <View style={full ? { height, backgroundColor: th.card, padding: 16, justifyContent: 'center' } : [styles.card, { backgroundColor: th.card }]}>
      <T bold size={11} color={th.muted} style={{ marginBottom: 8, letterSpacing: 0.5 }}>{te ? 'ప్రకటన · Advertisement' : 'Advertisement'}</T>
      <Pressable onPress={open} accessibilityRole={ad.linkUrl ? 'link' : 'image'} accessibilityLabel={`${te ? 'ప్రకటన' : 'Advertisement'}: ${ad.advertiser}`}
        style={full ? { flex: 1, maxHeight: height! - 170 } : undefined}>
        <Image source={{ uri: ad.imageUrl }} style={full ? { width: '100%', height: '100%', borderRadius: 12 } : { width: '100%', aspectRatio: 1, borderRadius: 10 }}
          contentFit="contain" cachePolicy="memory-disk" />
      </Pressable>
      <View style={[styles.row, { marginTop: 12 }]}>
        <T bold size={15} style={{ flex: 1 }} numberOfLines={1}>{ad.advertiser}</T>
        {ad.linkUrl ? (
          <Pressable onPress={open} style={[styles.cta, { backgroundColor: icon === 'logo-whatsapp' ? '#25D366' : th.green }]} accessibilityRole="button">
            <Ionicons name={icon as any} size={16} color="#fff" />
            <T bold size={14} color="#fff" style={{ marginLeft: 6 }}>{ad.cta || (te ? 'చూడండి' : 'Open')}</T>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 12, marginBottom: 14, borderRadius: 14, padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center' },
  cta: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 22 },
});
