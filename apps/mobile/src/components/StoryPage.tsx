/**
 * MAVY NEWS full-screen story card — clean layout:
 *  - photo on top (only a "Breaking" label when it is breaking news, and a small MAVY NEWS mark)
 *  - bold headline, then the whole short story (about 60 words — no "Read more" button)
 *  - one grey line: place · time · who wrote it
 *  - one action bar, five equal slots: like · comments · big round WhatsApp (centre) · share · more (save, listen, report, full story)
 * Tap the story to show/hide the top bar; swipe left to open the full story.
 */
import { LevelBadge } from './LevelBadge';
import React, { useMemo, useRef, useState } from 'react';
import { Logo } from './Logo';
import { Animated, Modal, PanResponder, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { levelName } from '../screens/JournalistScreens';
import { Ionicons } from '@expo/vector-icons';
import * as Speech from 'expo-speech';
import { useNavigation } from '@react-navigation/native';
import type { ArticleCard } from '../api/types';
import { HeroImage } from './NewsCard';
import { Image } from 'expo-image';
import { Button, T } from './ui';
import { categoryColor, useFont, useTheme } from '../theme';
import { timeAgo, useName, useT } from '../i18n';
import { useSettings } from '../store/settings';
import { reportArticle, shareArticle, useReaction, useToggleSave } from '../api/hooks';
import { ReactionButton } from './Reactions';
import { NAVY, RED, YELLOW, STATUS, LEVEL, Strap, category as posterCategory, dateText, timeText, headSize } from '../share/NewsPoster';

const initials = (name?: string | null) =>
  (name || 'MAVY').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

export function StoryPage({ a, height, index, total, onTap, topSpace = 0 }: { a: ArticleCard; height: number; index: number; total?: number; onTap?: () => void; topSpace?: number }) {
  const th = useTheme();
  const t = useT();
  const name = useName();
  const lang = useSettings((s) => s.language);
  const nav = useNavigation<any>();
  const [menu, setMenu] = useState(false);
  const [bodyH, setBodyH] = useState(0); // room left for the news text (measured), so it ends on a full line
  const r = useReaction(a, () => nav.navigate('Login'));
  const open = () => nav.navigate('Article', { slug: a.slug });
  const accent = categoryColor(a.category.slug);

  // Swipe left on the story to open the full story (the card follows your finger a little).
  const dx = useRef(new Animated.Value(0)).current;
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dx < -12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.8,
        onPanResponderMove: (_, g) => dx.setValue(Math.max(-120, Math.min(0, g.dx))),
        onPanResponderRelease: (_, g) => {
          if (g.dx < -70) open();
          Animated.spring(dx, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
        },
        onPanResponderTerminate: () => Animated.spring(dx, { toValue: 0, useNativeDriver: true }).start(),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a.slug],
  );
  const hasPhoto = !!(a.heroImageUrl || a.youtubeId); // a video shows its YouTube picture with a play mark
  const imageH = hasPhoto ? Math.round(height * 0.34) : 0; // no photo → no empty box, the words start at the top
  const place = a.scope === 'NATIONAL' || a.scope === 'INTERNATIONAL' ? a.placeLine ?? '' : a.locations[0] ? name(a.locations[0]) : '';
  const BAR = 64;
  const summaryLines = Math.max(4, Math.floor((height - imageH - BAR - (hasPhoto ? 185 : 245 + topSpace)) / 28));
  const who = a.reporter || 'MAVY NEWS';
  const te = lang === 'te';
  // who posted → where it happened → when: three clear lines under the story
  const role = a.sourceType === 'CITIZEN'
    ? ({ JUNIOR: te ? 'జూనియర్ జర్నలిస్ట్' : 'Junior Journalist', JOURNALIST: te ? 'జర్నలిస్ట్' : 'Journalist', SENIOR: te ? 'సీనియర్ జర్నలిస్ట్' : 'Senior Journalist' } as Record<string, string>)[a.reporterLevel ?? ''] ?? t.citizen
    : te ? 'కార్యాలయం' : 'Office';
  const whenText = `${new Date(a.publishedAt).toLocaleString(te ? 'te-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}  (${timeAgo(a.publishedAt, t)})`;

  const breaking = a.isBreaking || a.newsStatus === 'BREAKING';
  const status = a.newsStatus ? STATUS[a.newsStatus] : undefined;
  const cat = posterCategory(a);
  const when = new Date(a.incidentAt ?? a.publishedAt);
  const pp = a.posterPlace;
  const placeMain = pp ? (te ? pp.te : pp.en) : place;
  const placeSub = pp && te && pp.en !== pp.te ? pp.en : '';
  const hs = Math.min(hasPhoto ? 24 : 28, headSize(a.headline.length, te));
  const LH = 27;
  const desk = !a.reporter || a.reporter === 'MAVY NEWS';
  const lvl = a.reporterLevel ? LEVEL[a.reporterLevel] : null;
  // small reporter footer, like the poster: photo · "Reported by" · name + tick · designation | Posted on
  const footer = (
    <View style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: th.border, paddingVertical: 8, marginTop: 6 }]}>
      <Pressable disabled={desk || !a.reporterId} hitSlop={6} accessibilityRole="link" accessibilityLabel={a.reporter ?? 'MAVY NEWS'}
        onPress={() => nav.navigate('ListFeed', { title: a.reporter, filter: { authorId: a.reporterId } })} style={[styles.row, { flex: 1.6 }]}>
        {a.reporterPhoto && !desk
          ? <Image source={{ uri: a.reporterPhoto }} style={styles.face} contentFit="cover" />
          : <View style={[styles.face, { alignItems: 'center', justifyContent: 'center', backgroundColor: th.chip }]}><Ionicons name={desk ? 'newspaper' : 'person'} size={16} color={th.text} /></View>}
        <View style={{ flexShrink: 1 }}>
          <View style={styles.reported}><T bold size={9} color="#fff">Reported by</T></View>
          <View style={styles.row}>
            <T bold size={13} numberOfLines={1} style={{ flexShrink: 1 }}>{desk ? 'MAVY NEWS' : a.reporter}</T>
            {!desk ? <LevelBadge level={a.reporterLevel} size={14} /> : null}
          </View>
          {lvl && !desk ? <View style={styles.role}><T bold size={9} color={NAVY}>{lvl.en}</T></View> : null}
        </View>
      </Pressable>
      <View style={{ width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: th.border, marginHorizontal: 8 }} />
      <View style={[styles.row, { flex: 1 }]}>
        <Ionicons name="calendar-outline" size={15} color={th.text} style={{ marginRight: 5 }} />
        <View>
          <T size={9.5} color={th.muted}>Posted on</T>
          <T bold size={10.5}>{dateText(new Date(a.publishedAt), false)}</T>
          <T bold size={10.5}>{timeText(new Date(a.publishedAt), false)}</T>
        </View>
      </View>
    </View>
  );
  const byline = (
    <View style={{ paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: th.border }}>
              <View style={styles.row}>
                {a.reporterPhoto ? <Image source={{ uri: a.reporterPhoto }} style={{ width: 30, height: 30, borderRadius: 15, marginRight: 8, backgroundColor: th.border }} contentFit="cover" /> : null}
                <View style={{ flexShrink: 1 }}>
                  <View style={styles.row}>
                    <T bold size={14} numberOfLines={1} style={{ flexShrink: 1 }}>✍ {who}</T>
                    <LevelBadge level={a.reporterLevel} />
                  </View>
                  <T size={11.5} color={th.muted} numberOfLines={1}>{te ? 'వార్త అందించినవారు' : 'Posted by'} · {role}</T>
                </View>
              </View>
              {place ? <T size={13} color={th.muted} numberOfLines={1} style={{ marginTop: 6 }}>📍 {te ? 'ఘటన జరిగిన ప్రాంతం' : 'Place'}: <T size={13} bold color={th.text}>{place}</T></T> : null}
              <T size={13} color={th.muted} numberOfLines={1} style={{ marginTop: 3 }}>🗓 {te ? 'తేదీ' : 'Date'}: {whenText}</T>
    </View>
  );

  return (
    <View style={{ height, backgroundColor: th.card }}>
      <Animated.View style={{ flex: 1, transform: [{ translateX: dx }] }} {...pan.panHandlers}>
        <Pressable onPress={onTap ?? open} style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel={a.headline}>
          {a.imageOnly && a.heroImageUrl ? (
            // photo-only post: the whole picture fills the page (nothing cropped), place / time / reporter under it
            <View style={{ flex: 1, paddingBottom: BAR }}>
              <View style={{ flex: 1, backgroundColor: '#000', marginTop: topSpace }}>
                <Image source={{ uri: a.heroImageUrl }} style={{ flex: 1 }} contentFit="contain" cachePolicy="memory-disk" priority="high" accessibilityLabel={a.headline} />
                <Logo height={20} style={styles.brand} />
              </View>
              <View style={{ paddingHorizontal: 18, paddingBottom: 10 }}>{byline}</View>
            </View>
          ) : (<>
            {/* same look as the shared MAVY NEWS poster */}
            {hasPhoto ? (
              <View>
                <HeroImage a={a} height={imageH} instant />
                <View style={[styles.overTop, { top: topSpace }]}>
                  <Logo height={26} />
                  {breaking ? <Strap text="BREAKING NEWS" size={12} /> : null}
                </View>
                {a.heroImageCredit ? (
                  <View style={styles.creditChip}><Ionicons name="camera-outline" size={11} color="#fff" /><T size={10} color="#fff" style={{ marginLeft: 3 }} numberOfLines={1}>Photo: {a.heroImageCredit}</T></View>
                ) : null}
              </View>
            ) : (
              <View style={[styles.overTop, { position: 'relative', backgroundColor: NAVY, paddingTop: 10 + topSpace, paddingBottom: 8 }]}>
                <Logo height={26} />
                {breaking ? <Strap text="BREAKING NEWS" size={12} /> : null}
              </View>
            )}
            {/* place · incident date · time */}
            <View style={styles.strip}>
              <Ionicons name="location" size={18} color={RED} style={{ marginRight: 4 }} />
              <View style={{ flex: 1.5 }}>
                <T bold size={11.5} color="#fff" numberOfLines={2} style={te ? { fontFamily: 'NotoSansTelugu_700Bold' } : null}>{placeMain || 'MAVY NEWS'}</T>
                {placeSub ? <T size={9.5} color="rgba(255,255,255,0.8)" numberOfLines={1}>{placeSub}</T> : null}
              </View>
              <View style={styles.vline} />
              <Ionicons name="calendar-outline" size={14} color="#fff" style={{ marginRight: 3 }} />
              <T bold size={11} color={YELLOW} style={[{ flex: 1 }, te ? { fontFamily: 'NotoSansTelugu_700Bold' } : null]} numberOfLines={2}>{dateText(when, te)}</T>
              {a.incidentTimeKnown ? (<>
                <View style={styles.vline} />
                <Ionicons name="time-outline" size={14} color="#fff" style={{ marginRight: 3 }} />
                <T bold size={11} color={YELLOW} style={[{ flex: 1 }, te ? { fontFamily: 'NotoSansTelugu_700Bold' } : null]} numberOfLines={2}>{timeText(when, te)}</T>
              </>) : null}
            </View>
            <View style={{ paddingHorizontal: 16, paddingTop: 10, flex: 1, paddingBottom: BAR }}>
              {/* category and status */}
              <View style={[styles.row, { justifyContent: 'space-between' }]}>
                <View style={[styles.row, { flexShrink: 1 }]}>
                  <View style={styles.catTag}><View style={{ transform: [{ skewX: '14deg' }] }}>
                    <T bold size={12} color="#fff" numberOfLines={1} style={te ? { fontFamily: 'NotoSansTelugu_700Bold' } : null}>{te ? cat.te : cat.en}</T>
                  </View></View>
                  {te ? <T bold size={11} color={th.muted} style={{ marginLeft: 6 }} numberOfLines={1}>/ {cat.en}</T> : null}
                </View>
                {status ? <Strap text={te ? status.te : status.en} size={11} te={te} /> : null}
              </View>
              <T bold size={hs} color={RED} numberOfLines={3} style={[{ marginTop: 8, lineHeight: Math.round(hs * (te ? 1.45 : 1.22)) }, te ? { fontFamily: 'NotoSansTelugu_700Bold' } : null]}>{a.headline}</T>
              <View style={[styles.row, { marginTop: 2 }]}>
                <View style={{ height: 3, width: 90, backgroundColor: RED, borderRadius: 2 }} />
                <View style={{ height: 3, width: 50, backgroundColor: RED, opacity: 0.35, borderRadius: 2 }} />
              </View>
              {/* the news fills the room that is left, ending on a whole line */}
              <View style={{ flex: 1, marginTop: 8, overflow: 'hidden' }} onLayout={(e) => setBodyH(e.nativeEvent.layout.height)}>
                <T size={16} color={th.text} style={{ lineHeight: LH, opacity: 0.92 }} numberOfLines={Math.max(2, Math.floor((bodyH - 26) / LH))}>{a.summary}</T>
                <Pressable onPress={() => nav.navigate('Article', { slug: a.slug })} hitSlop={10} accessibilityRole="link" style={{ marginTop: 4, alignSelf: 'flex-start' }}>
                  <T bold size={14} color={th.green}>{t.readMore} ›</T>
                </Pressable>
              </View>
              {footer}
            </View>
          </>)}
        </Pressable>
      </Animated.View>

      {/* one action bar, five equal slots: like · comments · big WhatsApp (centre) · share · more */}
      <View style={[styles.bar, { height: BAR, borderColor: th.border, backgroundColor: th.card }]}>
        <View style={styles.slot}><ReactionButton mine={r.mine} top={r.top} count={r.likeCount} onReact={r.react} compactLook /></View>
        <View style={styles.slot}>
          <DockBtn icon="chatbubble-ellipses-outline" color={th.text} label={t.comments} count={a.commentCount}
            onPress={() => nav.navigate('Comments', { articleId: a.id, headline: a.headline })} />
        </View>
        <View style={styles.slot}>
          <Pressable onPress={() => shareArticle(a, 'whatsapp')} accessibilityRole="button" accessibilityLabel={t.whatsapp}
            style={({ pressed }) => [styles.wa, { opacity: pressed ? 0.85 : 1 }]}>
            <Ionicons name="logo-whatsapp" size={28} color="#fff" />
          </Pressable>
        </View>
        <View style={styles.slot}>
          <Pressable onPress={() => shareArticle(a)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t.share} style={styles.dockBtn}>
            <Ionicons name="arrow-redo-outline" size={23} color={th.text} />
          </Pressable>
        </View>
        <View style={styles.slot}>
          <Pressable onPress={() => setMenu(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t.more} style={styles.dockBtn}>
            <Ionicons name="ellipsis-vertical" size={21} color={th.text} />
          </Pressable>
        </View>
      </View>

      <MoreSheet a={a} visible={menu} onClose={() => setMenu(false)} onOpen={() => { setMenu(false); open(); }} />
    </View>
  );
}

function DockBtn({ icon, color, label, count, onPress }: { icon: any; color: string; label: string; count: number; onPress: () => void }) {
  const th = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${label} ${count}`} style={styles.dockBtn}>
      <Ionicons name={icon} size={22} color={color} />
      {count > 0 ? <T size={13} color={th.muted} style={{ marginLeft: 5 }}>{compact(count)}</T> : null}
    </Pressable>
  );
}

const compact = (n: number) => (n >= 100000 ? `${(n / 100000).toFixed(1)}L` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

/** ⋮ menu: open full story, save, listen, report. */
export function MoreSheet({ a, visible, onClose, onOpen }: { a: ArticleCard; visible: boolean; onClose: () => void; onOpen?: () => void }) {
  const th = useTheme();
  const t = useT();
  const saved = useSettings((s) => s.saved.some((x) => x.id === a.id));
  const toggleSave = useToggleSave();
  const [reporting, setReporting] = useState(false);
  const close = () => { setReporting(false); onClose(); };
  const items: { icon: any; label: string; onPress: () => void; color?: string }[] = [
    ...(onOpen ? [{ icon: 'reader-outline', label: t.openStory, onPress: onOpen }] : []),
    { icon: saved ? 'bookmark' : 'bookmark-outline', label: saved ? t.saved : t.save, onPress: () => { toggleSave(a, !saved); close(); } },
    { icon: 'volume-high-outline', label: t.listen, onPress: () => {
      Speech.stop();
      Speech.speak(`${a.headline}. ${a.summary}`, { language: a.language === 'te' ? 'te-IN' : 'en-IN', rate: 0.95 });
      close();
    } },
    { icon: 'flag-outline', label: t.report, color: th.red, onPress: () => setReporting(true) },
  ];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" />
      <View style={[styles.sheet, { backgroundColor: th.card }]}>
        <View style={[styles.grabber, { backgroundColor: th.border }]} />
        {reporting ? <ReportForm a={a} onDone={close} /> : items.map((it) => (
          <Pressable key={it.label} onPress={it.onPress} style={({ pressed }) => [styles.sheetRow, { opacity: pressed ? 0.6 : 1 }]} accessibilityRole="button">
            <Ionicons name={it.icon} size={22} color={it.color ?? th.text} />
            <T size={16} color={it.color} style={{ marginLeft: 14 }}>{it.label}</T>
          </Pressable>
        ))}
      </View>
    </Modal>
  );
}

const REASONS = ['FAKE', 'WRONG_INFO', 'OFFENSIVE', 'COPYRIGHT', 'PRIVACY', 'OTHER'] as const;

function ReportForm({ a, onDone }: { a: ArticleCard; onDone: () => void }) {
  const th = useTheme();
  const t = useT();
  const font = useFont();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [err, setErr] = useState('');
  if (state === 'done')
    return (
      <View style={{ alignItems: 'center', padding: 16 }}>
        <Ionicons name="checkmark-circle" size={48} color={th.green} />
        <T style={{ textAlign: 'center', marginTop: 8 }}>{t.reportThanks}</T>
        <Button title={t.done} onPress={onDone} style={{ marginTop: 16, alignSelf: 'stretch' }} />
      </View>
    );
  return (
    <View>
      <T bold size={17} style={{ marginBottom: 8 }}>{t.reportTitle}</T>
      {REASONS.map((k) => (
        <Pressable key={k} onPress={() => setReason(k)} style={styles.reason} accessibilityRole="radio" accessibilityState={{ checked: reason === k }}>
          <Ionicons name={reason === k ? 'radio-button-on' : 'radio-button-off'} size={22} color={reason === k ? th.green : th.muted} />
          <T style={{ marginLeft: 10 }}>{(t as any)[`r${k}`]}</T>
        </Pressable>
      ))}
      <TextInput value={note} onChangeText={setNote} placeholder={t.reportNote} placeholderTextColor={th.muted} maxLength={1000} multiline
        style={[styles.note, { color: th.text, borderColor: th.border, fontFamily: font() }]} accessibilityLabel={t.reportNote} />
      {state === 'error' ? <T color={th.red} style={{ marginTop: 6 }}>{err}</T> : null}
      <Button title={t.reportSend} kind="danger" disabled={!reason} loading={state === 'sending'} style={{ marginTop: 12 }}
        onPress={async () => {
          setState('sending');
          try {
            await reportArticle(a.id, reason!, note);
            setState('done');
          } catch (e: any) {
            setErr(e?.message ?? 'Error');
            setState('error');
          }
        }} />
    </View>
  );
}

const styles = StyleSheet.create({
  overTop: { position: 'absolute', left: 0, right: 0, paddingHorizontal: 10, paddingTop: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  creditChip: { position: 'absolute', right: 8, bottom: 6, maxWidth: 220, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
  strip: { backgroundColor: NAVY, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7 },
  vline: { width: 1, alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.35)', marginHorizontal: 6 },
  catTag: { backgroundColor: NAVY, paddingHorizontal: 10, paddingVertical: 3, transform: [{ skewX: '-14deg' }], borderRadius: 2 },
  face: { width: 38, height: 38, borderRadius: 19, borderWidth: 2, borderColor: RED, marginRight: 8 },
  reported: { alignSelf: 'flex-start', backgroundColor: RED, borderRadius: 3, paddingHorizontal: 5, paddingVertical: 1 },
  role: { alignSelf: 'flex-start', backgroundColor: '#DCE8F8', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center' },
  credit: { position: 'absolute', right: 8, bottom: 6, textShadowColor: '#000', textShadowRadius: 3 },
  tag: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 6, marginRight: 8 },
  breaking: { position: 'absolute', left: 12, top: 12, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 6 },
  brand: { position: 'absolute', left: 12, bottom: 10 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 4 },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  wa: { width: 54, height: 54, borderRadius: 27, backgroundColor: '#1FAF54', alignItems: 'center', justifyContent: 'center', marginTop: -18, elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  photoLabels: { position: 'absolute', left: 12, right: 12, bottom: 30, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  catPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 14 },
  glass: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 14 },
  storySheet: { marginTop: -20, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 16, flex: 1 },
  citizen: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, marginBottom: 6 },
  headRow: { flexDirection: 'row', alignItems: 'stretch' },
  accentBar: { width: 4, borderRadius: 2, marginRight: 10, marginVertical: 4 },
  byline: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  avatar: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  readPill: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 4 },
  rail: { position: 'absolute', right: 4, width: 3, borderRadius: 2, overflow: 'hidden' },
  dock: { position: 'absolute', left: 12, right: 12, bottom: 12, flexDirection: 'row', alignItems: 'center' },
  waPill: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1FAF54', borderRadius: 24, paddingHorizontal: 14, height: 46, elevation: 3, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  capsule: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', borderRadius: 24, height: 46, marginHorizontal: 8 },
  dockBtn: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, paddingVertical: 6 },
  shareBtn: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { padding: 20, paddingBottom: 32, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  grabber: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 12 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  reason: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9 },
  note: { borderWidth: 1.5, borderRadius: 12, padding: 12, minHeight: 70, marginTop: 8, fontSize: 15, textAlignVertical: 'top' },
});
