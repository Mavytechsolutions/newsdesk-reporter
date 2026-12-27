import React, { useState } from 'react';
import { LevelBadge } from './LevelBadge';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { ytThumb } from './VideoPlayer';
import type { ArticleCard } from '../api/types';
import { useTheme } from '../theme';
import { T, IconBtn } from './ui';
import { timeAgo, useName, useT } from '../i18n';
import { useSettings } from '../store/settings';
import { shareArticle, useToggleSave } from '../api/hooks';

/** Shown when a story has no photo: brand colour block with the category name. */
export function HeroImage({ a, height, instant }: { a: ArticleCard; height: number; instant?: boolean }) {
  const th = useTheme();
  const name = useName();
  const uri = a.heroImageUrl ?? (a.youtubeId ? ytThumb(a.youtubeId) : null);
  if (uri)
    return (
      <View style={{ width: '100%', height }}>
        <Image source={{ uri }} style={{ width: '100%', height }} contentFit="cover" transition={instant ? 0 : 200} priority={instant ? 'high' : 'normal'} cachePolicy="memory-disk" accessibilityLabel={a.headline} />
        {a.youtubeId ? (
          <View style={styles.playWrap} pointerEvents="none">
            <View style={[styles.play, { width: Math.min(64, height / 2.5), height: Math.min(64, height / 2.5), borderRadius: 999 }]}>
              <Ionicons name="play" size={Math.min(32, height / 5)} color="#fff" style={{ marginLeft: 3 }} />
            </View>
          </View>
        ) : null}
      </View>
    );
  return (
    <View style={{ width: '100%', height, backgroundColor: a.isBreaking ? th.red : th.navy, alignItems: 'center', justifyContent: 'center' }}>
      <T bold color="#fff" size={13} style={{ opacity: 0.7, letterSpacing: 2 }}>MAVY NEWS</T>
      <T bold color="#fff" size={22}>{name(a.category)}</T>
    </View>
  );
}

export function Meta({ a, light }: { a: ArticleCard; light?: boolean }) {
  const th = useTheme();
  const t = useT();
  const name = useName();
  const color = light ? 'rgba(255,255,255,0.85)' : th.muted;
  const place = a.scope === 'NATIONAL' || a.scope === 'INTERNATIONAL' ? a.placeLine ?? '' : a.locations[0] ? name(a.locations[0]) : '';
  return (
    <View style={styles.metaRow}>
      {a.isBreaking && <View style={[styles.badge, { backgroundColor: th.red }]}><T bold size={11} color="#fff">{t.breaking}</T></View>}
      {a.sourceType === 'CITIZEN' && <View style={[styles.badge, { backgroundColor: th.citizen }]}><T bold size={11} color="#fff">{t.citizen}</T></View>}
      <T size={12} color={color}>{[name(a.category), place, timeAgo(a.publishedAt, t)].filter(Boolean).join(' · ')}</T>
    </View>
  );
}

export function CardActions({ a, light }: { a: ArticleCard; light?: boolean }) {
  const th = useTheme();
  const t = useT();
  const saved = useSettings((s) => s.saved.some((x) => x.id === a.id));
  const toggleSave = useToggleSave();
  const c = light ? '#fff' : th.muted;
  return (
    <View style={styles.actions}>
      <IconBtn label={t.whatsapp} name="logo-whatsapp" color={light ? '#fff' : '#25D366'} onPress={() => shareArticle(a, 'whatsapp')} />
      <IconBtn label={t.share} name="share-social-outline" color={c} onPress={() => shareArticle(a)} />
      <IconBtn label={saved ? t.saved : t.save} name={saved ? 'bookmark' : 'bookmark-outline'} color={saved ? th.green : c} onPress={() => toggleSave(a, !saved)} />
    </View>
  );
}

/** A picture shown whole (no cropping), at its own shape — for photo-only posts. */
export function FullPhoto({ uri, label, maxHeight }: { uri: string; label?: string; maxHeight?: number }) {
  const [ratio, setRatio] = useState(4 / 5);
  return (
    <Image source={{ uri }} accessibilityLabel={label} cachePolicy="memory-disk" contentFit="contain"
      onLoad={(e: any) => { const w = e?.source?.width, h = e?.source?.height; if (w && h) setRatio(w / h); }}
      style={{ width: '100%', aspectRatio: ratio, maxHeight, backgroundColor: '#000' }} />
  );
}

/** Compact feed card: photo, headline, short summary, meta and actions. */
export function NewsCard({ a, onPress }: { a: ArticleCard; onPress: () => void }) {
  const th = useTheme();
  if (a.imageOnly && a.heroImageUrl) {
    // photo-only post: just the whole picture, then place/time and share buttons
    return (
      <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.card, { backgroundColor: th.card, opacity: pressed ? 0.92 : 1 }]}>
        <FullPhoto uri={a.heroImageUrl} label={a.headline} />
        <View style={{ paddingHorizontal: 14, paddingVertical: 10 }}>
          <Meta a={a} />
          <View style={styles.footer}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
            <T size={12} color={th.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{a.reporter ? `✍ ${a.reporter}` : a.sourceLabel}</T>
            {a.reporter ? <LevelBadge level={a.reporterLevel} size={14} /> : null}
          </View>
            <CardActions a={a} />
          </View>
        </View>
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.card, { backgroundColor: th.card, opacity: pressed ? 0.92 : 1 }]}>
      {a.heroImageUrl || a.youtubeId ? <HeroImage a={a} height={180} /> : null}
      <View style={{ padding: 14 }}>
        <Meta a={a} />
        <T bold size={18} style={{ marginTop: 6 }}>{a.headline}</T>
        <T color={th.muted} size={14} numberOfLines={3} style={{ marginTop: 6 }}>{a.summary}</T>
        <View style={styles.footer}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
            <T size={12} color={th.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{a.reporter ? `✍ ${a.reporter}` : a.sourceLabel}</T>
            {a.reporter ? <LevelBadge level={a.reporterLevel} size={14} /> : null}
          </View>
          <CardActions a={a} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  playWrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  play: { backgroundColor: 'rgba(220,38,38,0.92)', alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 16, overflow: 'hidden', marginHorizontal: 12, marginBottom: 14, elevation: 1, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  badge: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: 4 },
  footer: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  actions: { flexDirection: 'row', alignItems: 'center' },
});
