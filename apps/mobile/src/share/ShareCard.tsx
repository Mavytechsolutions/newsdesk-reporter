/**
 * Sharing a story as a branded MAVY NEWS picture: we draw a card off-screen,
 * take a picture of it, and send picture + headline + link to WhatsApp (or any app).
 * If anything fails (no WhatsApp, web preview, old phone), we fall back to sharing text.
 */
import { LevelBadge } from '../components/LevelBadge';
import React, { useEffect, useRef, useState } from 'react';
import { Logo } from '../components/Logo';
import { Platform, Share as RNShare, StyleSheet, View, Linking } from 'react-native';
import { Image } from 'expo-image';
import { create } from 'zustand';
import * as Haptics from 'expo-haptics';
import type { ArticleCard } from '../api/types';
import { api } from '../api/client';
import { captureAndShare, shareLink } from './capture';
import { T } from '../components/ui';

type Via = 'any' | 'whatsapp';
interface Req { a: ArticleCard; via: Via; done: () => void }
const useShareQueue = create<{ req: Req | null }>(() => ({ req: null }));

/** Text-only share (no picture could be made): headline, summary and link. */
const shareText = (a: ArticleCard) => `${a.headline}\n\n${a.summary}\n\n👉 ${a.shareUrl}\n— MAVY NEWS`;
/** With the picture card the story is already in the picture, so the message is only the link. */
const cardText = (a: ArticleCard) => `👉 ${a.shareUrl}\n— MAVY NEWS`;

async function textOnly(a: ArticleCard, via: Via) {
  const text = shareText(a);
  if (via === 'whatsapp') {
    const url = `whatsapp://send?text=${encodeURIComponent(text)}`;
    if (await Linking.canOpenURL(url).catch(() => false)) return Linking.openURL(url);
  }
  await RNShare.share({ message: text, title: a.headline }).catch(() => undefined);
}

/** Public entry point used by every share button. */
export async function shareArticle(a: ArticleCard, via: Via = 'any') {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  api(`/articles/${a.id}/share`, { method: 'POST' }).catch(() => undefined);
  if (Platform.OS === 'web') return textOnly(a, via);
  // video stories go as a link, like a Facebook reel on WhatsApp: a big video card with
  // "views • likes | Video by MAVY NEWS"; tapping it opens the video in the app (or the Play Store)
  if (a.youtubeId && !a.imageOnly) {
    try { return await shareLink(a.shareUrl, a.headline, via); } catch { /* fall back to the picture */ }
  }
  await new Promise<void>((resolve) => {
    useShareQueue.setState({ req: { a, via, done: resolve } });
    setTimeout(resolve, 15000); // never leave the button stuck
  });
}

/** Mount once near the root of the app. Renders the picture card off-screen when a share is requested. */
export function ShareCardHost() {
  const req = useShareQueue((s) => s.req);
  const ref = useRef<any>(null);
  const imageReady = useRef(false);
  const [ratio, setRatio] = useState(4 / 5); // photo-only posts keep the picture's own shape
  const faceReady = useRef(false);

  useEffect(() => {
    if (!req) return;
    imageReady.current = !(req.a.heroImageUrl || req.a.youtubeId);
    faceReady.current = !req.a.reporterPhoto;
    let cancelled = false;
    (async () => {
      // wait (max ~2.5 s) for the photo to load so it appears in the picture
      for (let i = 0; i < 25 && !(imageReady.current && faceReady.current); i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 120)); // one more frame for layout
      try {
        await captureAndShare(ref, cardText(req.a), req.a.headline, req.via);
      } catch {
        if (!cancelled) await textOnly(req.a, req.via);
      } finally {
        req.done();
        useShareQueue.setState({ req: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [req]);

  if (!req) return null;
  const a = req.a;
  const te = a.language === 'te';
  const photo = a.heroImageUrl ?? (a.youtubeId ? `https://i.ytimg.com/vi/${a.youtubeId}/hqdefault.jpg` : null);
  const reporter = a.reporter || 'MAVY NEWS';
  const loc = a.locations?.[0];
  const place = a.placeLine || (loc ? (te ? loc.nameTe : loc.nameEn) : '');
  return (
    <View style={styles.offscreen} pointerEvents="none">
      <View ref={ref} collapsable={false} style={styles.card}>
        {a.imageOnly && photo ? null : <View style={styles.top}>
          <Logo height={30} />
          <T size={11} color="rgba(255,255,255,0.85)" style={{ fontFamily: 'NotoSansTelugu_400Regular' }}>మీ ఊరి వార్తలు · హైపర్ లోకల్</T>
        </View>}
        {a.imageOnly && photo ? (
          // photo-only post: the whole picture, uncropped, then who sent it and the MAVY NEWS strip
          <Image source={{ uri: photo }} style={{ width: '100%', aspectRatio: ratio }} contentFit="contain"
            onLoad={(e: any) => { const w = e?.source?.width, h = e?.source?.height; if (w && h) setRatio(w / h); setTimeout(() => (imageReady.current = true), 80); }}
            onError={() => (imageReady.current = true)} />
        ) : photo ? (
          <Image source={{ uri: photo }} style={{ width: '100%', height: 200 }} contentFit="cover"
            onLoad={() => (imageReady.current = true)} onError={() => (imageReady.current = true)} />
        ) : null /* no photo: no empty box, the headline starts right under the name bar */}
        {a.imageOnly && photo ? null : <View style={{ padding: 14 }}>
          {a.isBreaking && <View style={styles.breaking}><T bold size={11} color="#fff">{te ? 'బ్రేకింగ్' : 'BREAKING'}</T></View>}
          <T bold size={19} color="#0B1220" style={{ lineHeight: 29, fontFamily: te ? 'NotoSansTelugu_700Bold' : undefined }}>{a.headline}</T>
          <T size={14.5} color="#28303F" style={{ marginTop: 6, lineHeight: 24, fontFamily: te ? 'NotoSansTelugu_400Regular' : undefined }} numberOfLines={9}>
            {a.summary}
          </T>
        </View>}
        {/* who posted it: shown on every shared picture */}
        <View style={styles.byline}>
          {a.reporterPhoto ? (
            <Image source={{ uri: a.reporterPhoto }} style={styles.face} contentFit="cover"
              onLoad={() => (faceReady.current = true)} onError={() => (faceReady.current = true)} />
          ) : null}
          <View style={{ flex: 1 }}>
            <T bold size={13} color="#0B1F3A" style={{ fontFamily: te ? 'NotoSansTelugu_700Bold' : undefined }} numberOfLines={1}>
              ✍ {te ? 'వార్త అందించినవారు' : 'Reported by'}: {reporter}{' '}
              {a.reporter ? <LevelBadge level={a.reporterLevel} size={14} /> : null}
            </T>
            {place ? (
              <T size={11.5} color="#4B5563" style={{ marginTop: 1, fontFamily: te ? 'NotoSansTelugu_400Regular' : undefined }} numberOfLines={1}>📍 {place}</T>
            ) : null}
          </View>
        </View>
        <View style={styles.footer}>
          <T size={11} color="#fff" style={{ flex: 1, fontFamily: 'NotoSansTelugu_400Regular' }}>
            {te ? 'పూర్తి వార్త MAVY NEWS యాప్‌లో' : 'Full story on the MAVY NEWS app'}
          </T>
          <Logo height={22} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Far off-screen but still rendered, so it can be captured.
  offscreen: { position: 'absolute', left: -2000, top: 0, width: 360 },
  card: { width: 360, backgroundColor: '#fff' },
  top: { backgroundColor: '#0B1F3A', paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  noPhoto: { height: 150, backgroundColor: '#0B1F3A', alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  breaking: { alignSelf: 'flex-start', backgroundColor: '#D7262E', borderRadius: 4, paddingHorizontal: 7, marginBottom: 6 },
  byline: { backgroundColor: '#EEF3FA', paddingHorizontal: 14, paddingVertical: 8, borderTopWidth: 1, borderColor: '#DCE4F0', flexDirection: 'row', alignItems: 'center' },
  face: { width: 42, height: 42, borderRadius: 21, marginRight: 10, borderWidth: 2, borderColor: '#fff', backgroundColor: '#DCE4F0' },
  footer: { backgroundColor: '#0B1F3A', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 9 },
  badge: { backgroundColor: '#16A34A', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1 },
});
