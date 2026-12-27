/**
 * Citizen journalists: "Become a journalist today" (name + place + Aadhaar photo),
 * the journalist desk (level, points, my stories) and writing a story from the phone.
 * Levels: Junior (0–99 approved stories, 5 points each) → Journalist (100+, 10) → Senior (500+, 20, badge).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { useQueryClient } from '@tanstack/react-query';
import { api, apiUpload, useAuth } from '../api/client';
import { useCategories, useJournalistMe, useLocations, useMyPosts } from '../api/hooks';
import type { JournalistLevel, MyPost, Place, Scope } from '../api/types';
import { Button, Chip, ErrorState, T } from '../components/ui';
import { useTheme } from '../theme';
import { useName, useT } from '../i18n';
import { DropField, PickSheet, PlaceSelect, placeOf, type PlaceValue } from './PlacesScreen';
import { useSettings } from '../store/settings';

/** Success message that also works in the web preview (where Alert does nothing). */
function done(message: string, ok: string, then: () => void) {
  if (Platform.OS === 'web') { window.alert(message); then(); return; }
  Alert.alert('MAVY NEWS', message, [{ text: ok, onPress: then }], { cancelable: false });
}

/** youtube.com/watch?v=…, youtu.be/…, youtube.com/shorts/… (the server checks again) */
const isYoutube = (v: string) => /^(https?:\/\/)?((www|m)\.)?(youtube\.com\/(watch\?(.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)[A-Za-z0-9_-]{11}/.test(v.trim());

// ---------- words (Telugu / English) ----------
const W = {
  te: {
    become: 'జర్నలిస్ట్ అవ్వండి — ఈ రోజే!', becomeHint: 'మీ ఊరి వార్తలు మీరే రాయండి. మా ఎడిటర్లు చూసి ప్రచురిస్తారు. ప్రతి వార్తకు పాయింట్లు గెలవండి.',
    apply: 'దరఖాస్తు చేయండి', loginFirst: 'ముందు ఫోన్ నంబర్‌తో లాగిన్ అవ్వండి',
    approvedNow: '🎉 అభినందనలు! మీరు ఇప్పుడు MAVY NEWS జర్నలిస్ట్. ప్రొఫైల్ → నా జర్నలిస్ట్ డెస్క్ నుండి వార్తలు పంపండి.', rejectedNow: 'మీ జర్నలిస్ట్ దరఖాస్తు ఆమోదం పొందలేదు. కారణం ప్రొఫైల్‌లో చూడండి.', openDesk: 'డెస్క్ తెరవండి', later: 'తర్వాత',
    pending: 'మీ దరఖాస్తు పరిశీలనలో ఉంది', pendingHint: 'MAVY NEWS టీమ్ మీ వివరాలు చూసి త్వరలో ఆమోదిస్తుంది.',
    rejected: 'మీ దరఖాస్తు ఆమోదం పొందలేదు', reason: 'కారణం', applyAgain: 'మళ్లీ దరఖాస్తు చేయండి',
    suspended: 'మీ జర్నలిస్ట్ అనుమతి తాత్కాలికంగా నిలిపివేయబడింది. దయచేసి MAVY NEWS ను సంప్రదించండి.',
    write: 'వార్త రాయండి', desk: 'నా జర్నలిస్ట్ డెస్క్', points: 'పాయింట్లు', stories: 'ప్రచురిత వార్తలు',
    toNext: (n: number, lvl: string) => `${lvl} కావడానికి ఇంకా ${n} వార్తలు`, top: 'మీరు అత్యున్నత స్థాయిలో ఉన్నారు!',
    perPost: (p: number) => `ప్రతి ఆమోదిత వార్తకు ${p} పాయింట్లు`,
    fullName: 'పూర్తి పేరు (ఆధార్‌లో ఉన్నట్లు)', namePh: 'ఉదా: కె. రమేష్ కుమార్',
    yourPlace: 'మీరు ఎక్కడి నుంచి వార్తలు పంపుతారు?', state: 'రాష్ట్రం', district: 'జిల్లా', mandal: 'మండలం / పట్టణం (ఐచ్ఛికం)',
    aadhaar: 'ఆధార్ కార్డ్ ఫోటో', aadhaarHint: 'మాస్క్‌డ్ ఆధార్ (చివరి 4 అంకెలు మాత్రమే కనిపించేది) పంపితే మంచిది. ఆధార్ నంబర్ మేము అడగము. ఆమోదం/తిరస్కరణ తర్వాత ఫోటో శాశ్వతంగా తొలగించబడుతుంది.',
    camera: 'ఫోటో తీయండి', gallery: 'గ్యాలరీ నుంచి', change: 'మార్చండి',
    consent: 'నా వయస్సు 18 ఏళ్లు పైబడి ఉంది. ఈ ఆధార్ నాదే. నేను నిజమైన, నేను స్వయంగా చూసిన/నిర్ధారించిన వార్తలు మాత్రమే పంపుతాను. తప్పుడు వార్తలు పంపితే నా అనుమతి రద్దు కావచ్చని అంగీకరిస్తున్నాను.',
    send: 'దరఖాస్తు పంపండి', sent: 'దరఖాస్తు పంపబడింది! ఆమోదం వచ్చాక మీరు వార్తలు పంపగలరు.',
    needName: 'మీ పూర్తి పేరు రాయండి', needPlace: 'మీ జిల్లా ఎంచుకోండి', needPhoto: 'ఆధార్ ఫోటో జత చేయండి', needConsent: 'ప్రకటనను అంగీకరించండి',
    levels: 'స్థాయిలు & పాయింట్లు', levelRow: (from: number, p: number) => `${from}+ వార్తలు · ఒక్కో వార్తకు ${p} పాయింట్లు`,
    myStories: 'నా వార్తలు', noStories: 'ఇంకా వార్తలు పంపలేదు. "వార్త రాయండి" నొక్కండి.',
    editorSays: 'ఎడిటర్ సూచన', fixResend: 'సరిచేసి మళ్లీ పంపండి',
    lang: 'భాష', headline: 'హెడ్‌లైన్', headlinePh: 'చిన్నగా, స్పష్టంగా — ఏమి జరిగింది?', body: 'పూర్తి వార్త', bodyPh: 'ఎవరు, ఏమి, ఎక్కడ, ఎప్పుడు, ఎందుకు — వివరంగా రాయండి.',
    video: 'వీడియో — YouTube లింక్ (ఐచ్ఛికం)', videoHint: 'వీడియోను MAVY NEWS YouTube ఛానెల్‌లో పెట్టి, YouTube యాప్‌లో Share → Copy link చేసి ఇక్కడ పేస్ట్ చేయండి.', badVideo: 'ఇది YouTube వీడియో లింక్ కాదు',
    category: 'వర్గం', place: 'ప్రాంతం', photo: 'ఫోటో (ఐచ్ఛికం)', photoHint: 'మీరే తీసిన ఫోటో మాత్రమే. ఇంటర్నెట్ ఫోటోలు వద్దు (కాపీరైట్).',
    sendStory: 'ఎడిటర్‌కు పంపండి', storySent: 'వార్త ఎడిటర్‌కు పంపబడింది! ఆమోదం తర్వాత యాప్‌లో కనిపిస్తుంది, మీకు పాయింట్లు వస్తాయి.',
    needHeadline: 'హెడ్‌లైన్ కనీసం 10 అక్షరాలు ఉండాలి', needBody: 'వార్త కనీసం 30 అక్షరాలు ఉండాలి', needCat: 'వర్గం ఎంచుకోండి',
    rules: 'గుర్తుంచుకోండి: నిజమైన వార్తలు మాత్రమే · వ్యక్తిగత దూషణలు వద్దు · బాధితుల పేర్లు/ముఖాలు (పిల్లలు, లైంగిక నేరాలు) వెల్లడించవద్దు.',
    wait: 'దయచేసి ఆగండి…', ok: 'సరే', error: 'సమస్య',
  },
  en: {
    become: 'Become a journalist today!', becomeHint: 'Report the news from your area. Our editors check and publish it. Earn points for every story.',
    apply: 'Apply now', loginFirst: 'Log in with your phone number first',
    approvedNow: '🎉 Congratulations! You are now a MAVY NEWS journalist. Send news from Profile → My journalist desk.', rejectedNow: 'Your journalist request was not approved. See the reason in Profile.', openDesk: 'Open desk', later: 'Later',
    pending: 'Your request is being checked', pendingHint: 'The MAVY NEWS team will review your details soon.',
    rejected: 'Your request was not approved', reason: 'Reason', applyAgain: 'Apply again',
    suspended: 'Your journalist access is paused. Please contact MAVY NEWS.',
    write: 'Write a story', desk: 'My journalist desk', points: 'Points', stories: 'Published stories',
    toNext: (n: number, lvl: string) => `${n} more stories to become ${lvl}`, top: 'You are at the top level!',
    perPost: (p: number) => `${p} points for every approved story`,
    fullName: 'Full name (as on Aadhaar)', namePh: 'e.g. K. Ramesh Kumar',
    yourPlace: 'Where will you report from?', state: 'State', district: 'District', mandal: 'Mandal / town (optional)',
    aadhaar: 'Aadhaar card photo', aadhaarHint: 'A masked Aadhaar (only the last 4 digits visible) is best. We never ask for your Aadhaar number. The photo is deleted for good after the decision.',
    camera: 'Take photo', gallery: 'From gallery', change: 'Change',
    consent: 'I am over 18. This Aadhaar is mine. I will send only true news that I have seen or checked myself. I accept that sending false news can end my access.',
    send: 'Send request', sent: 'Request sent! Once approved, you can send stories.',
    needName: 'Write your full name', needPlace: 'Choose your district', needPhoto: 'Add your Aadhaar photo', needConsent: 'Please accept the declaration',
    levels: 'Levels & points', levelRow: (from: number, p: number) => `${from}+ stories · ${p} points per story`,
    myStories: 'My stories', noStories: 'No stories yet. Tap "Write a story".',
    editorSays: 'Editor says', fixResend: 'Fix and resend',
    lang: 'Language', headline: 'Headline', headlinePh: 'Short and clear — what happened?', body: 'Full story', bodyPh: 'Who, what, where, when, why — in detail.',
    video: 'Video — YouTube link (optional)', videoHint: 'Put the video on YouTube, then in the YouTube app press Share → Copy link and paste it here.', badVideo: 'This is not a YouTube video link',
    category: 'Category', place: 'Place', photo: 'Photo (optional)', photoHint: 'Only photos you took yourself. No internet photos (copyright).',
    sendStory: 'Send to editor', storySent: 'Story sent to the editor! It appears in the app after approval, and you get points.',
    needHeadline: 'Headline needs at least 10 letters', needBody: 'Story needs at least 30 letters', needCat: 'Choose a category',
    rules: 'Remember: true news only · no personal attacks · never reveal names/faces of victims (children, sexual crimes).',
    wait: 'Please wait…', ok: 'OK', error: 'Problem',
  },
};
type Words = typeof W.te;
function useW(): Words { return useSettings((s) => s.language) === 'te' ? W.te : (W.en as Words); }

const LEVEL_NAME: Record<JournalistLevel, { te: string; en: string }> = {
  JUNIOR: { te: 'జూనియర్ జర్నలిస్ట్', en: 'Junior Journalist' },
  JOURNALIST: { te: 'జర్నలిస్ట్', en: 'Journalist' },
  SENIOR: { te: 'సీనియర్ జర్నలిస్ట్', en: 'Senior Journalist' },
};
export function levelName(level: JournalistLevel, lang: 'te' | 'en') { return LEVEL_NAME[level][lang]; }

const STATUS: Record<string, { te: string; en: string; color: string }> = {
  SUBMITTED: { te: 'సమీక్షకు వెళ్లింది', en: 'Waiting for review', color: '#2563EB' },
  IN_REVIEW: { te: 'సమీక్షలో ఉంది', en: 'In review', color: '#2563EB' },
  CHANGES_REQUESTED: { te: 'మార్పులు కావాలి', en: 'Needs changes', color: '#B45309' },
  APPROVED: { te: 'ఆమోదించారు', en: 'Approved', color: '#7C3AED' },
  SCHEDULED: { te: 'షెడ్యూల్ అయింది', en: 'Scheduled', color: '#7C3AED' },
  PUBLISHED: { te: 'ప్రచురితం', en: 'Published', color: '#16A34A' },
  REJECTED: { te: 'తిరస్కరించారు', en: 'Not approved', color: '#D7262E' },
  ARCHIVED: { te: 'తీసివేశారు', en: 'Taken down', color: '#D7262E' },
  DRAFT: { te: 'డ్రాఫ్ట్', en: 'Draft', color: '#6B7280' },
};

/** Level badge. Seniors get the gold ribbon. */
export function LevelBadge({ level, small }: { level: JournalistLevel; small?: boolean }) {
  const lang = useSettings((s) => s.language);
  const colors = { JUNIOR: ['#E9EEF6', '#0B1F3A'], JOURNALIST: ['#DCF3E4', '#0E6B32'], SENIOR: ['#FDF1D6', '#8A5A00'] }[level];
  return (
    <View style={[styles.badge, { backgroundColor: colors[0] }, small && { paddingVertical: 1, paddingHorizontal: 7 }]}>
      <Ionicons name={level === 'SENIOR' ? 'ribbon' : level === 'JOURNALIST' ? 'shield-checkmark' : 'create'} size={small ? 11 : 14} color={colors[1]} />
      <T bold size={small ? 10.5 : 12.5} color={colors[1]} style={{ marginLeft: 4 }}>{levelName(level, lang)}</T>
    </View>
  );
}

// ---------- tells the person the moment their request is approved / rejected (app open or brought back) ----------
export function JournalistWatcher({ onOpenDesk }: { onOpenDesk: () => void }) {
  const w = useW();
  const q = useJournalistMe();
  const qc = useQueryClient();
  const prev = useRef<string | undefined>(undefined);
  const st = q.data?.state;
  React.useEffect(() => {
    const before = prev.current;
    prev.current = st;
    if (before !== 'PENDING' || !st || st === 'PENDING') return;
    qc.invalidateQueries({ queryKey: ['journalist'] });
    qc.invalidateQueries({ queryKey: ['me'] });
    if (st === 'APPROVED') {
      if (Platform.OS === 'web') { window.alert(w.approvedNow); return; }
      Alert.alert('MAVY NEWS', w.approvedNow, [{ text: w.later, style: 'cancel' }, { text: w.openDesk, onPress: onOpenDesk }]);
    } else if (st === 'REJECTED') {
      if (Platform.OS === 'web') window.alert(w.rejectedNow); else Alert.alert('MAVY NEWS', w.rejectedNow);
    }
  }, [st]);
  return null;
}

// ---------- Profile card ----------
export function JournalistCard({ navigation }: { navigation: any }) {
  const th = useTheme();
  const w = useW();
  const lang = useSettings((s) => s.language);
  const loggedIn = useAuth((s) => s.loggedIn);
  const q = useJournalistMe();
  const box = [styles.card, { backgroundColor: th.card, borderColor: th.green }];

  if (!loggedIn || !q.data || q.data.state === 'NONE' || q.data.state === 'REJECTED') {
    const rejected = q.data?.state === 'REJECTED';
    return (
      <View style={box}>
        <View style={styles.row}>
          <View style={[styles.iconCircle, { backgroundColor: th.green }]}><Ionicons name="mic" size={22} color="#fff" /></View>
          <T bold size={17} style={{ flex: 1, marginLeft: 10 }}>{rejected ? w.rejected : w.become}</T>
        </View>
        {rejected && q.data?.application?.note ? <T color={th.red} style={{ marginTop: 8 }}>{w.reason}: {q.data.application.note}</T> : null}
        <T color={th.muted} style={{ marginTop: 8, lineHeight: 22 }}>{w.becomeHint}</T>
        <Button title={rejected ? w.applyAgain : w.apply} icon="arrow-forward" style={{ marginTop: 12 }}
          onPress={() => (loggedIn ? navigation.navigate('BecomeJournalist') : navigation.navigate('Login'))} />
        {!loggedIn ? <T size={12} color={th.muted} style={{ marginTop: 6, textAlign: 'center' }}>{w.loginFirst}</T> : null}
      </View>
    );
  }
  const d = q.data;
  if (d.state === 'PENDING')
    return (
      <View style={box}>
        <View style={styles.row}>
          <Ionicons name="hourglass-outline" size={24} color={th.green} />
          <T bold size={16} style={{ marginLeft: 10, flex: 1 }}>{w.pending}</T>
        </View>
        <T color={th.muted} style={{ marginTop: 6 }}>{w.pendingHint}</T>
      </View>
    );
  if (d.state === 'SUSPENDED')
    return (<View style={[styles.card, { backgroundColor: th.card, borderColor: th.red }]}><T color={th.red} bold>{w.suspended}</T></View>);
  return (
    <View style={box}>
      <Pressable onPress={() => navigation.navigate('JournalistDesk')} accessibilityRole="button">
        <View style={styles.row}>
          <LevelBadge level={d.level!} />
          <View style={{ flex: 1 }} />
          <Ionicons name="chevron-forward" size={18} color={th.muted} />
        </View>
        <View style={[styles.row, { marginTop: 12 }]}>
          <Stat value={d.points} label={w.points} />
          <Stat value={d.approvedPosts} label={w.stories} />
        </View>
        <Progress approved={d.approvedPosts} next={d.next} lang={lang} />
      </Pressable>
      <Button title={w.write} icon="create-outline" style={{ marginTop: 12 }} onPress={() => navigation.navigate('WriteStory')} />
    </View>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  const th = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <T bold size={26} color={th.green}>{value}</T>
      <T size={12.5} color={th.muted}>{label}</T>
    </View>
  );
}

function Progress({ approved, next, lang }: { approved: number; next: { level: JournalistLevel; at: number; remaining: number } | null; lang: 'te' | 'en' }) {
  const th = useTheme();
  const w = useW();
  if (!next) return <T bold color={th.green} style={{ marginTop: 10 }}>🏆 {w.top}</T>;
  const start = next.level === 'JOURNALIST' ? 0 : 100;
  const pct = Math.max(0.03, Math.min(1, (approved - start) / (next.at - start)));
  return (
    <View style={{ marginTop: 12 }}>
      <View style={[styles.track, { backgroundColor: th.chip }]}><View style={[styles.fill, { width: `${pct * 100}%`, backgroundColor: th.green }]} /></View>
      <T size={12.5} color={th.muted} style={{ marginTop: 5 }}>{w.toNext(next.remaining, levelName(next.level, lang))}</T>
    </View>
  );
}

// the place dropdowns (State → District → Mandal) live in PlacesScreen so every screen uses the same ones
export { PlaceSelect, placeOf } from './PlacesScreen';
export type { PlaceValue } from './PlacesScreen';

export async function pickPhoto(fromCamera: boolean) {
  const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, exif: false };
  const r = fromCamera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets?.[0]) return null;
  const a = r.assets[0];
  // Phone photos and Aadhaar images saved from a PDF can be 5–20 MB; the server takes up to 12 MB, and big uploads fail on
  // weak mobile data. Make every photo a normal JPEG with its longest side 1600 px (≈200–500 KB) — still sharp enough to read.
  try {
    const big = Math.max(a.width || 0, a.height || 0);
    const resize = big > 1600 ? [{ resize: (a.width || 0) >= (a.height || 0) ? { width: 1600 } : { height: 1600 } }] : [];
    const small = await manipulateAsync(a.uri, resize, { compress: 0.75, format: SaveFormat.JPEG });
    return { uri: small.uri, name: 'photo.jpg', type: 'image/jpeg' };
  } catch {
    return { uri: a.uri, name: a.fileName ?? 'photo.jpg', type: a.mimeType ?? 'image/jpeg' };
  }
}

function PhotoField({ photo, setPhoto }: { photo: { uri: string; name: string; type: string } | null; setPhoto: (p: any) => void }) {
  const th = useTheme();
  const w = useW();
  return (
    <View>
      {photo ? <Image source={{ uri: photo.uri }} style={styles.preview} resizeMode="cover" /> : null}
      <View style={[styles.row, { marginTop: 8 }]}>
        <Button kind="outline" icon="camera-outline" title={w.camera} style={{ flex: 1, marginRight: 8 }} onPress={async () => { const p = await pickPhoto(true); if (p) setPhoto(p); }} />
        <Button kind="outline" icon="images-outline" title={w.gallery} style={{ flex: 1 }} onPress={async () => { const p = await pickPhoto(false); if (p) setPhoto(p); }} />
      </View>
      {photo ? <Pressable onPress={() => setPhoto(null)}><T color={th.red} size={13} style={{ marginTop: 6 }}>✕ {w.change}</T></Pressable> : null}
    </View>
  );
}

// ---------- Become a journalist ----------
export function BecomeJournalistScreen({ navigation }: any) {
  const th = useTheme();
  const w = useW();
  const lang = useSettings((s) => s.language);
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [place, setPlace] = useState<PlaceValue>({});
  const [photo, setPhoto] = useState<{ uri: string; name: string; type: string } | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scroller = useRef<any>(null);
  const nameBox = useRef<any>(null);

  const submit = async () => {
    setError('');
    if (name.trim().length < 3) {
      // The name box is at the top of a long screen: take the person there and open the keyboard.
      scroller.current?.scrollTo({ y: 0, animated: true });
      setTimeout(() => nameBox.current?.focus(), 350);
      return setError(w.needName);
    }
    if (!placeOf(place)) return setError(w.needPlace);
    if (!photo) return setError(w.needPhoto);
    if (!consent) return setError(w.needConsent);
    setBusy(true);
    try {
      await apiUpload('/journalist/apply', { name: name.trim(), locationId: placeOf(place)!.id, consent: 'true' }, photo);
      await qc.invalidateQueries({ queryKey: ['journalist'] });
      done(w.sent, w.ok, () => navigation.goBack());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView ref={scroller} style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <T bold size={22}>{w.become}</T>
      <T color={th.muted} style={{ marginTop: 6, lineHeight: 22 }}>{w.becomeHint}</T>
      <LevelsTable lang={lang} />

      <T bold style={styles.label}>{w.fullName} *</T>
      <TextInput ref={nameBox} value={name} onChangeText={(v) => { setName(v); if (error === w.needName) setError(''); }} placeholder={w.namePh} placeholderTextColor={th.muted} maxLength={80}
        style={[styles.input, { color: th.text, borderColor: th.border, backgroundColor: th.card }]} accessibilityLabel={w.fullName} />

      <T bold style={styles.label}>{w.yourPlace} *</T>
      <PlaceSelect value={place} onChange={setPlace} allowAllDistricts={false} />

      <T bold style={styles.label}>{w.aadhaar} *</T>
      <T size={13} color={th.muted} style={{ lineHeight: 20 }}>🔒 {w.aadhaarHint}</T>
      <PhotoField photo={photo} setPhoto={setPhoto} />

      <Pressable onPress={() => setConsent(!consent)} style={[styles.row, { marginTop: 18, alignItems: 'flex-start' }]} accessibilityRole="checkbox" accessibilityState={{ checked: consent }}>
        <Ionicons name={consent ? 'checkbox' : 'square-outline'} size={26} color={consent ? th.green : th.muted} />
        <T size={14} style={{ flex: 1, marginLeft: 10, lineHeight: 22 }}>{w.consent}</T>
      </Pressable>

      {error ? <T color={th.red} bold style={{ marginTop: 12 }}>{error}</T> : null}
      <Button title={busy ? w.wait : w.send} icon="send" loading={busy} disabled={busy} onPress={submit} style={{ marginTop: 16 }} />
    </ScrollView>
  );
}

function LevelsTable({ lang, levels }: { lang: 'te' | 'en'; levels?: { level: JournalistLevel; from: number; points: number }[] }) {
  const th = useTheme();
  const w = useW();
  // points per story come from the office's current rules (they can change, or be doubled)
  const rows: [JournalistLevel, number, number][] = levels?.length ? levels.map((l) => [l.level, l.from, l.points]) : [['JUNIOR', 0, 5], ['JOURNALIST', 100, 10], ['SENIOR', 500, 20]];
  return (
    <View style={[styles.card, { backgroundColor: th.card, borderColor: th.border, marginTop: 14 }]}>
      <T bold size={15} style={{ marginBottom: 6 }}>{w.levels}</T>
      {rows.map(([lvl, from, p]) => (
        <View key={lvl} style={[styles.row, { marginTop: 8 }]}>
          <LevelBadge level={lvl} small />
          <T size={13} color={th.muted} style={{ marginLeft: 8, flex: 1 }}>{w.levelRow(from, p)}</T>
        </View>
      ))}
    </View>
  );
}

// ---------- Journalist desk ----------
export function JournalistDeskScreen({ navigation }: any) {
  const th = useTheme();
  const w = useW();
  const lang = useSettings((s) => s.language);
  const me = useJournalistMe();
  const posts = useMyPosts();
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  const d = me.data;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
      {!d ? <ActivityIndicator color={th.green} style={{ margin: 30 }} /> : (
        <View style={[styles.card, { backgroundColor: th.card, borderColor: th.green }]}>
          <T bold size={19}>{d.name}</T>
          <View style={[styles.row, { marginTop: 6 }]}>{d.level ? <LevelBadge level={d.level} /> : null}</View>
          <View style={[styles.row, { marginTop: 12 }]}>
            <Stat value={d.points} label={w.points} />
            <Stat value={d.approvedPosts} label={w.stories} />
          </View>
          {d.pointsPerPost ? <T size={13} color={th.muted} style={{ marginTop: 6 }}>{w.perPost(d.pointsPerPost)}</T> : null}
          {(d as any).doublePoints ? <T bold size={13} color="#D7262E" style={{ marginTop: 4 }}>🎉 {lang === 'te' ? `ఇప్పుడు ${(d as any).doublePoints} రెట్లు పాయింట్లు!` : `${(d as any).doublePoints}× points offer now!`}</T> : null}
          {d.level ? (
            <Pressable onPress={() => navigation.navigate('Wallet')} accessibilityRole="button" style={[styles.walletBtn, { borderColor: '#0B1F3A' }]}>
              <Ionicons name="wallet-outline" size={22} color="#0B1F3A" />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <T bold size={15} color="#0B1F3A">{lang === 'te' ? 'నా వాలెట్ — పాయింట్లు డబ్బుగా' : 'My wallet — points to money'}</T>
                <T size={12.5} color={th.muted}>{lang === 'te' ? `${d.points} పాయింట్లు = ₹${(((d as any).pointsValuePaise ?? 0) / 100).toFixed(2).replace(/\.00$/, '')}` : `${d.points} points = ₹${(((d as any).pointsValuePaise ?? 0) / 100).toFixed(2).replace(/\.00$/, '')}`}</T>
              </View>
              <Ionicons name="chevron-forward" size={18} color={th.muted} />
            </Pressable>
          ) : null}
          {d.level ? <Progress approved={d.approvedPosts} next={d.next} lang={lang} /> : null}
          {d.state === 'APPROVED' ? <Button title={w.write} icon="create-outline" style={{ marginTop: 14 }} onPress={() => navigation.navigate('WriteStory')} /> : null}
          {d.state === 'SUSPENDED' ? <T color={th.red} bold style={{ marginTop: 10 }}>{w.suspended}</T> : null}
        </View>
      )}
      <LevelsTable lang={lang} levels={(d as any)?.levels} />
      <T bold size={18} style={{ marginTop: 8, marginBottom: 8 }}>{w.myStories}</T>
      {posts.isPending ? <ActivityIndicator color={th.green} /> : posts.isError ? <ErrorState error={posts.error} onRetry={() => posts.refetch()} />
        : !posts.data?.length ? <T color={th.muted}>{w.noStories}</T>
        : posts.data.map((p) => <PostRow key={p.id} p={p} lang={lang} onFix={() => navigation.navigate('WriteStory', { post: p })} />)}
    </ScrollView>
  );
}

function PostRow({ p, lang, onFix }: { p: MyPost; lang: 'te' | 'en'; onFix: () => void }) {
  const th = useTheme();
  const w = useW();
  const s = STATUS[p.status] ?? STATUS.DRAFT;
  return (
    <View style={[styles.card, { backgroundColor: th.card, borderColor: th.border }]}>
      <View style={styles.row}>
        <View style={[styles.status, { backgroundColor: s.color }]}><T bold size={11.5} color="#fff">{s[lang]}</T></View>
        {p.points ? <T bold color={th.green} style={{ marginLeft: 8 }}>+{p.points}</T> : null}
        <View style={{ flex: 1 }} />
        <T size={12} color={th.muted}>{new Date(p.createdAt).toLocaleDateString(lang === 'te' ? 'te-IN' : 'en-IN', { day: 'numeric', month: 'short' })}</T>
      </View>
      <T bold size={15.5} style={{ marginTop: 8, lineHeight: 24 }}>{p.headline}</T>
      <T size={12.5} color={th.muted} style={{ marginTop: 2 }}>{lang === 'te' ? p.category.nameTe : p.category.nameEn}{p.location ? ` · 📍 ${lang === 'te' ? p.location.nameTe : p.location.nameEn}` : ''}</T>
      {p.editorNote && p.status !== 'PUBLISHED' ? (
        <View style={[styles.note, { backgroundColor: th.chip }]}>
          <T size={13.5}><T bold size={13.5}>{w.editorSays}: </T>{p.editorNote}</T>
        </View>
      ) : null}
      {p.status === 'CHANGES_REQUESTED' ? <Button title={w.fixResend} icon="create-outline" kind="outline" style={{ marginTop: 10 }} onPress={onFix} /> : null}
    </View>
  );
}

/** After publishing a breaking story: how many phones the alert reached (or why it was not sent). */
export function alertNote(alert: any, lang: string) {
  if (!alert) return '';
  const te = lang === 'te';
  if (alert.error) return te ? `\n\n⚠ బ్రేకింగ్ నోటిఫికేషన్ వెళ్లలేదు: ${alert.error}` : `\n\n⚠ Breaking alert not sent: ${alert.error}`;
  return te ? `\n\n🔔 బ్రేకింగ్ నోటిఫికేషన్ ${alert.sent} ఫోన్లకు వెళ్లింది.` : `\n\n🔔 Breaking alert sent to ${alert.sent} phones.`;
}

// ---------- share-poster details ----------
export const NEWS_STATUS_LIST = [
  { k: 'EXCLUSIVE', te: '⭐ ఎక్స్‌క్లూజివ్', en: '⭐ Exclusive' },
  { k: 'DEVELOPING', te: '⏳ డెవలపింగ్ స్టోరీ', en: '⏳ Developing story' },
  { k: 'OFFICIAL', te: '🏛 అధికారిక సమాచారం', en: '🏛 Official update' },
];
/** "10:30" in 12-hour form */
function hhmm(d: Date) { const h = d.getHours() % 12 || 12; return `${h}:${String(d.getMinutes()).padStart(2, '0')}`; }
/** day + "10:30" + AM/PM → Date (null when the time is not valid) */
function incidentDate(day: Date, time: string, pm: boolean): Date | null {
  const m = /^(\d{1,2})[:.]?(\d{2})?$/.exec(time.trim());
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] ?? 0);
  if (h < 1 || h > 12 || min > 59) return null;
  if (h === 12) h = 0;
  const d = new Date(day); d.setHours(h + (pm ? 12 : 0), min, 0, 0);
  return d;
}

// ---------- Write a story (new, or fix one the editor sent back) ----------
export function WriteStoryScreen({ navigation, route }: any) {
  const th = useTheme();
  const w = useW();
  const name = useName();
  const qc = useQueryClient();
  const editing: MyPost | undefined = route?.params?.post;
  /** admin / sub-admin writing from the admin panel: same form, but it is published at once (no approval) */
  const asAdmin: boolean = !!route?.params?.admin;
  const appLang = useSettings((s) => s.language);
  const cats = useCategories();
  const [lang, setLang] = useState<'te' | 'en'>(editing?.language ?? appLang);
  const [headline, setHeadline] = useState(editing?.headline ?? '');
  const [body, setBody] = useState(editing?.body ?? '');
  /** photo-only post: no headline or matter, readers see just the picture */
  const [imageOnly, setImageOnly] = useState<boolean>(!!(editing as any)?.imageOnly);
  const [categoryId, setCategoryId] = useState<string | undefined>(undefined);
  const [catSheet, setCatSheet] = useState(false);
  // the National / International / state sections are chosen as the news area below, not as a topic
  const AREA_SLUGS = ['national', 'international', 'andhra-pradesh', 'telangana'];
  const catList = (cats.data ?? []).filter((c) => !c.isVirtual && !AREA_SLUGS.includes(c.slug));
  const L = (te: string, en: string) => (appLang === 'te' ? te : en);
  const editScope: Scope | undefined = editing?.scope as Scope | undefined
    ?? (editing?.category.slug === 'national' ? 'NATIONAL' : editing?.category.slug === 'international' ? 'INTERNATIONAL' : undefined);
  const [scope, setScope] = useState<Scope>(editScope ?? 'LOCAL');
  const states = useLocations();
  const [stateId, setStateId] = useState<string | undefined>(editScope === 'STATE' ? editing?.location?.id : undefined);
  const [place, setPlace] = useState<PlaceValue>(
    editing?.location && editScope !== 'STATE' ? { district: { ...editing.location, type: 'DISTRICT' } as Place } : {});
  // a story first written under the National / International section keeps a normal topic: ask for one again
  const startCat = editing && AREA_SLUGS.includes(editing.category.slug) ? undefined : editing?.category.id;
  const [photo, setPhoto] = useState<{ uri: string; name: string; type: string } | null>(null);
  const [keepPhoto, setKeepPhoto] = useState<string | null>(editing?.heroImageUrl ?? null);
  const [video, setVideo] = useState(editing?.youtubeId ? `https://youtu.be/${editing.youtubeId}` : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // share-poster details: news status, when it happened, who took the photo
  const [newsStatus, setNewsStatus] = useState<string | null>((editing as any)?.newsStatus === 'BREAKING' ? null : (editing as any)?.newsStatus ?? null);
  /** "this is breaking news": the office sees it in Review; when approved every reader gets a notification */
  const [breaking, setBreaking] = useState<boolean>(!!(editing as any)?.isBreaking || (editing as any)?.newsStatus === 'BREAKING');
  const startInc = (editing as any)?.incidentAt ? new Date((editing as any).incidentAt) : new Date();
  const [incDay, setIncDay] = useState<Date>(new Date(startInc.getFullYear(), startInc.getMonth(), startInc.getDate()));
  // the time box starts EMPTY: a time is shown on the poster only when the reporter types one
  const [incTime, setIncTime] = useState((editing as any)?.incidentTimeKnown ? hhmm(startInc) : '');
  const [incPm, setIncPm] = useState(startInc.getHours() >= 12);
  const [photoCredit, setPhotoCredit] = useState<string>((editing as any)?.photoCredit ?? '');
  useEffect(() => { if (startCat) setCategoryId(startCat); }, [startCat]);

  // admin editing an existing story (from Review stories): load it into the same form
  const editId: string | undefined = route?.params?.editId;
  const [loaded, setLoaded] = useState<any>(null);
  useEffect(() => { if (editId) navigation.setOptions({ title: L('వార్త మార్చండి', 'Edit story') }); }, [editId]);
  useEffect(() => {
    if (!editId) return;
    (async () => {
      try {
        const a: any = await api(`/newsroom/articles/${editId}`);
        const t = a.translations.find((x: any) => x.language === appLang) ?? a.translations[0];
        setLoaded(a);
        setLang(t.language); setHeadline(t.headline); setBody(t.body || t.summary); setImageOnly(!!a.imageOnly);
        setKeepPhoto(a.heroImageUrl ?? null);
        setNewsStatus(a.newsStatus === 'BREAKING' ? null : a.newsStatus ?? null);
        setBreaking(!!a.isBreaking || a.newsStatus === 'BREAKING');
        setPhotoCredit(a.heroImageCredit && a.heroImageCredit !== 'MAVY NEWS' ? a.heroImageCredit : '');
        if (a.incidentAt) { const d = new Date(a.incidentAt); setIncDay(new Date(d.getFullYear(), d.getMonth(), d.getDate())); setIncTime(a.incidentTimeKnown ? hhmm(d) : ''); setIncPm(d.getHours() >= 12); }
        setVideo(a.youtubeId ? `https://youtu.be/${a.youtubeId}` : '');
        const area: Scope = a.scope ?? 'LOCAL';
        setScope(area);
        if (!AREA_SLUGS.includes(a.category?.slug)) setCategoryId(a.categoryId);
        const loc = a.locations?.[0]?.location;
        if (loc && area === 'STATE') setStateId(loc.id);
        else if (loc && loc.type === 'DISTRICT') setPlace({ district: loc });
        else if (loc && loc.type === 'STATE') setPlace({ state: loc });
        else if (loc) {
          // a mandal: find its district from the place's path (/state/district/mandal/)
          const [stateId2, districtId] = String(loc.path).split('/').filter(Boolean);
          const ds: Place[] = await api(`/locations?parentId=${stateId2}`);
          const d = ds.find((x) => x.id === districtId);
          setPlace(d ? { district: d, mandal: loc } : { mandal: loc });
        }
      } catch (e) { setError((e as Error).message); }
    })();
  }, [editId]);

  const submit = async () => {
    setError('');
    if (imageOnly) {
      if (!photo && !keepPhoto) return setError(L('ఫోటో జత చేయండి', 'Add the photo'));
    } else {
      if (headline.trim().length < 10) return setError(w.needHeadline);
      if (body.trim().length < 30) return setError(w.needBody);
    }
    // a photo-only post still carries a short automatic headline/text (for search, the website and links)
    const hl = imageOnly ? (lang === 'te' ? '📷 చిత్ర వార్త · MAVY NEWS' : '📷 Photo news · MAVY NEWS') : headline.trim();
    const txt = imageOnly ? (lang === 'te' ? 'ఈ వార్త చిత్ర రూపంలో ఉంది. చిత్రాన్ని చూడండి — MAVY NEWS' : 'This news is shared as a picture. See the photo — MAVY NEWS') : body.trim();
    if (!categoryId) return setError(w.needCat);
    if (video.trim() && !isYoutube(video)) return setError(w.badVideo);
    let locationId: string | null = null;
    if (scope === 'LOCAL') {
      if (!placeOf(place)) return setError(L('ఈ వార్త ఏ ఊరిది / జిల్లాది ఎంచుకోండి', 'Choose the district / mandal of this news'));
      locationId = placeOf(place)!.id;
    } else if (scope === 'STATE') {
      if (!stateId) return setError(L('రాష్ట్రం ఎంచుకోండి', 'Choose the state'));
      locationId = stateId;
    }
    const timeGiven = incTime.trim() !== '';
    const noon = new Date(incDay); noon.setHours(12, 0, 0, 0);
    const incidentAt = timeGiven ? incidentDate(incDay, incTime, incPm) : noon;
    if (!incidentAt) return setError(L('సమయం ఇలా రాయండి: 10:30 (తెలియకపోతే ఖాళీగా వదిలేయండి)', 'Write the time like 10:30 (leave it empty if not known)'));
    if (timeGiven && incidentAt.getTime() > Date.now() + 10 * 60_000) return setError(L('ఘటన సమయం భవిష్యత్తులో ఉండకూడదు', 'The incident time cannot be in the future'));
    const poster = { newsStatus, incidentAt: incidentAt.toISOString(), incidentTimeKnown: timeGiven, isBreaking: breaking };
    setBusy(true);
    try {
      let heroImageUrl = keepPhoto;
      if (photo) heroImageUrl = (await apiUpload<{ url: string }>(asAdmin ? '/newsroom/media' : '/journalist/media', {}, photo)).url;
      if (asAdmin) {
        const words = txt.split(/\s+/);
        const summary = (words.length > 100 ? words.slice(0, 100).join(' ') + '…' : txt).slice(0, 1200);
        if (editId) {
          if (!loaded) return;
          // keep the story's other language as it is; replace only the one edited here
          const others = loaded.translations.filter((x: any) => x.language !== lang)
            .map((x: any) => ({ language: x.language, headline: x.headline, summary: x.summary, body: x.body }));
          await api(`/newsroom/articles/${editId}`, { method: 'PATCH', body: {
            translations: [{ language: lang, headline: hl, summary, body: txt }, ...(imageOnly ? [] : others)],
            categoryId, scope, imageOnly, locationIds: locationId ? [locationId] : [],
            ...(heroImageUrl ? { heroImageUrl, heroImageCredit: photoCredit.trim() || loaded.heroImageCredit || 'MAVY NEWS' } : { heroImageUrl: null }),
            ...poster,
            videoUrl: video.trim() || null,
            ...(loaded.status === 'PUBLISHED' ? { correctionNote: 'Edited from the admin app' } : {}),
          } });
          await qc.invalidateQueries({ queryKey: ['feed'] });
          await qc.invalidateQueries({ queryKey: ['admin'] });
          done(L('✔ మార్పులు సేవ్ అయ్యాయి.', '✔ Changes saved.'), w.ok, () => navigation.goBack());
          return;
        }
        const a = await api<{ id: string }>('/newsroom/articles', { method: 'POST', body: {
          translations: [{ language: lang, headline: hl, summary, body: txt }],
          categoryId, scope, imageOnly, locationIds: locationId ? [locationId] : [],
          ...(heroImageUrl ? { heroImageUrl, heroImageCredit: photoCredit.trim() || 'MAVY NEWS' } : {}),
          ...poster,
          videoUrl: video.trim() || null,
        } });
        let last: any;
        for (const action of ['submit', 'start_review', 'approve', 'publish'])
          last = await api(`/newsroom/articles/${a.id}/transition`, { method: 'POST', body: { action } });
        await qc.invalidateQueries({ queryKey: ['feed'] });
        await qc.invalidateQueries({ queryKey: ['admin'] });
        done(L('✔ వార్త ప్రచురించబడింది — ఇప్పుడు యాప్‌లో, వెబ్‌సైట్‌లో కనిపిస్తుంది.', '✔ News published — it is live in the app and on the website now.') + alertNote(last?.alert, appLang), w.ok, () => navigation.goBack());
        return;
      }
      const payload = { language: lang, headline: hl, body: txt, categoryId, scope, locationId, heroImageUrl, videoUrl: video.trim() || null, imageOnly, ...poster, photoCredit: photoCredit.trim() || null };
      if (editing) await api(`/journalist/posts/${editing.id}`, { method: 'PATCH', body: payload });
      else await api('/journalist/posts', { method: 'POST', body: payload });
      await qc.invalidateQueries({ queryKey: ['journalist'] });
      done(w.storySent, w.ok, () => navigation.goBack());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      {editing?.editorNote ? (
        <View style={[styles.note, { backgroundColor: th.chip, marginTop: 0 }]}><T size={14}><T bold size={14}>{w.editorSays}: </T>{editing.editorNote}</T></View>
      ) : null}
      {asAdmin ? null : <T size={13} color={th.muted} style={{ lineHeight: 20 }}>⚠️ {w.rules}</T>}

      <T bold style={styles.label}>{w.lang}</T>
      <View style={styles.row}>
        <Chip label="తెలుగు" active={lang === 'te'} onPress={() => setLang('te')} />
        <Chip label="English" active={lang === 'en'} onPress={() => setLang('en')} />
      </View>

      <Pressable onPress={() => setBreaking(!breaking)} accessibilityRole="checkbox" accessibilityState={{ checked: breaking }}
        style={[styles.breakTick, { borderColor: breaking ? '#D7262E' : th.border, backgroundColor: breaking ? '#FDECEC' : th.card }]}>
        <Ionicons name={breaking ? 'checkbox' : 'square-outline'} size={26} color={breaking ? '#D7262E' : th.muted} />
        <View style={{ flex: 1, marginLeft: 10 }}>
          <T bold size={15} color={breaking ? '#D7262E' : th.text}>🔴 {L('ఇది బ్రేకింగ్ న్యూస్', 'This is breaking news')}</T>
          <T size={12} color={th.muted} style={{ marginTop: 2 }}>
            {asAdmin
              ? L('ప్రచురించగానే అందరు పాఠకులకు నోటిఫికేషన్ వెళ్తుంది', 'Every reader gets a notification when it is published')
              : L('ఆఫీస్ ఆమోదించగానే అందరు పాఠకులకు నోటిఫికేషన్ వెళ్తుంది. సాధారణ వార్తకు టిక్ చేయవద్దు.', 'When the office approves it, every reader gets a notification. Do not tick for normal news.')}
          </T>
        </View>
      </Pressable>

      <T bold style={styles.label}>{L('పోస్ట్ రకం', 'Type of post')}</T>
      <View style={styles.row}>
        <Chip label={L('📰 వార్త (హెడ్‌లైన్ + మేటర్)', '📰 News (headline + matter)')} active={!imageOnly} onPress={() => setImageOnly(false)} />
        <Chip label={L('🖼 ఫోటో మాత్రమే', '🖼 Only photo')} active={imageOnly} onPress={() => setImageOnly(true)} />
      </View>
      {imageOnly ? (
        <T size={13} color={th.muted} style={{ marginTop: 6, lineHeight: 20 }}>
          {L('హెడ్‌లైన్, మేటర్ అవసరం లేదు. కింద ఫోటో జత చేయండి — యాప్‌లో ఫోటో మాత్రమే పూర్తిగా కనిపిస్తుంది.', 'No headline or matter needed. Add the photo below — the app shows just the full photo.')}
        </T>
      ) : (<>
      <T bold style={styles.label}>{w.headline} *</T>
      {/* wraps onto several lines (a one-line box scrolls sideways, so the start of a long headline can't be reached) */}
      <TextInput value={headline} onChangeText={(v) => setHeadline(v.replace(/\s*\n\s*/g, ' '))} placeholder={w.headlinePh} placeholderTextColor={th.muted} maxLength={160}
        multiline submitBehavior="blurAndSubmit" returnKeyType="done" textAlignVertical="top" scrollEnabled={false}
        style={[styles.input, { color: th.text, borderColor: th.border, backgroundColor: th.card, minHeight: 56 }]} accessibilityLabel={w.headline} />
      <T size={11.5} color={th.muted} style={{ textAlign: 'right', marginTop: 3 }}>{headline.length} / 160</T>

      <T bold style={styles.label}>{w.body} *</T>
      <TextInput value={body} onChangeText={setBody} placeholder={w.bodyPh} placeholderTextColor={th.muted} maxLength={5000} multiline textAlignVertical="top"
        style={[styles.input, { color: th.text, borderColor: th.border, backgroundColor: th.card, minHeight: 180, lineHeight: 26 }]} accessibilityLabel={w.body} />
      <T size={11.5} color={th.muted} style={{ textAlign: 'right', marginTop: 3 }}>{body.length} / 5000</T>
      </>)}

      <View style={{ marginTop: 18 }}>
        <DropField label={`${w.category} *`} value={catList.find((c) => c.id === categoryId) ? name(catList.find((c) => c.id === categoryId)!) : null} onPress={() => setCatSheet(true)} />
      </View>
      <PickSheet visible={catSheet} title={w.category} items={catList as any} selectedId={categoryId} search
        onPick={(c) => { if (c) setCategoryId(c.id); setCatSheet(false); }} onClose={() => setCatSheet(false)} />

      <T bold style={styles.label}>{L('ఈ వార్త ఎక్కడిది? *', 'Where is this news from? *')}</T>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        {([
          ['LOCAL', L('📍 లోకల్ (మండలం / జిల్లా)', '📍 Local (mandal / district)')],
          ['STATE', L('🏛 రాష్ట్రం మొత్తం', '🏛 Whole state')],
          ['NATIONAL', L('🇮🇳 జాతీయం', '🇮🇳 National')],
          ['INTERNATIONAL', L('🌍 అంతర్జాతీయం', '🌍 International')],
        ] as [Scope, string][]).map(([k, label]) => <Chip key={k} label={label} active={scope === k} onPress={() => setScope(k)} />)}
      </View>
      {scope === 'LOCAL' ? (
        <View style={{ marginTop: 8 }}><PlaceSelect value={place} onChange={setPlace} allowAllDistricts={false} /></View>
      ) : scope === 'STATE' ? (
        <View style={[styles.row, { marginTop: 8 }]}>
          {(states.data ?? []).filter((s) => s.type === 'STATE').map((st) => (
            <Chip key={st.id} label={appLang === 'te' ? st.nameTe : st.nameEn} active={stateId === st.id} onPress={() => setStateId(st.id)} />
          ))}
        </View>
      ) : (
        <T size={13} color={th.muted} style={{ marginTop: 6, lineHeight: 20 }}>
          {scope === 'NATIONAL'
            ? L('దేశ వార్త: అందరు పాఠకులకు, "జాతీయం" విభాగంలో కనిపిస్తుంది. ఊరు ఎంచుకోవాల్సిన అవసరం లేదు.', 'India news: shown to every reader and in the National section. No place needed.')
            : L('ప్రపంచ వార్త: అందరు పాఠకులకు, "అంతర్జాతీయం" విభాగంలో కనిపిస్తుంది. ఊరు ఎంచుకోవాల్సిన అవసరం లేదు.', 'World news: shown to every reader and in the International section. No place needed.')}
        </T>
      )}

      <T bold style={styles.label}>{L('ఘటన జరిగిన తేదీ *', 'Incident date *')}</T>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        {[0, 1, 2].map((n) => {
          const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n);
          const label = n === 0 ? L('ఈ రోజు', 'Today') : n === 1 ? L('నిన్న', 'Yesterday') : L('మొన్న', '2 days ago');
          return <Chip key={n} label={`${label} · ${d.getDate()}/${d.getMonth() + 1}`} active={incDay.getTime() === d.getTime()} onPress={() => setIncDay(d)} />;
        })}
      </View>
      <T bold style={styles.label}>{L('ఘటన జరిగిన సమయం (తెలిస్తేనే)', 'Incident time (only if known)')}</T>
      <T size={12} color={th.muted} style={{ marginBottom: 6 }}>
        {L('ప్రమాదం, ఘటన జరిగిన సమయం మాత్రమే రాయండి. ప్రకటనలు, కార్యక్రమాల వార్తలకు ఖాళీగా వదిలేయండి — పోస్టర్‌లో తేదీ మాత్రమే వస్తుంది.',
          'Only for an accident or incident. Leave empty for announcements and events — the poster then shows only the date.')}
      </T>
      <View style={styles.row}>
        <TextInput value={incTime} onChangeText={(v) => setIncTime(v.replace(/[^0-9:.]/g, '').slice(0, 5))} placeholder="10:30" placeholderTextColor={th.muted}
          keyboardType="numbers-and-punctuation" maxLength={5} accessibilityLabel={L('సమయం', 'Time')}
          style={[styles.input, { color: th.text, borderColor: !incTime.trim() || incidentDate(incDay, incTime, incPm) ? th.border : th.red, backgroundColor: th.card, width: 96, textAlign: 'center', marginRight: 8 }]} />
        <Chip label="AM" active={!incPm} onPress={() => setIncPm(false)} />
        <Chip label="PM" active={incPm} onPress={() => setIncPm(true)} />
        {incTime ? <Chip label={L('✕ తీసివేయి', '✕ Clear')} active={false} onPress={() => setIncTime('')} /> : null}
      </View>

      <T bold style={styles.label}>{L('వార్త స్థితి (ఐచ్ఛికం)', 'News status (optional)')}</T>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        <Chip label={L('ఏదీ కాదు', 'None')} active={!newsStatus} onPress={() => setNewsStatus(null)} />
        {NEWS_STATUS_LIST.map((st) => <Chip key={st.k} label={L(st.te, st.en)} active={newsStatus === st.k} onPress={() => setNewsStatus(st.k)} />)}
      </View>

      <T bold style={styles.label}>{w.photo}{imageOnly ? ' *' : ''}</T>
      <T size={13} color={th.muted}>{w.photoHint}</T>
      {keepPhoto && !photo ? (
        <View>
          <Image source={{ uri: keepPhoto }} style={styles.preview} resizeMode="cover" />
          <Pressable onPress={() => setKeepPhoto(null)}><T color={th.red} size={13} style={{ marginTop: 6 }}>✕ {w.change}</T></Pressable>
        </View>
      ) : <PhotoField photo={photo} setPhoto={setPhoto} />}

      {photo || keepPhoto ? (<>
        <T bold style={styles.label}>📷 {L('ఫోటో తీసినవారు', 'Photo by')}</T>
        <TextInput value={photoCredit} onChangeText={setPhotoCredit} maxLength={80} placeholderTextColor={th.muted}
          placeholder={asAdmin ? 'MAVY NEWS' : L('మీ పేరు (వేరే వారు తీస్తే వారి పేరు)', 'Your name (or who took the photo)')}
          style={[styles.input, { color: th.text, borderColor: th.border, backgroundColor: th.card }]} accessibilityLabel={L('ఫోటో తీసినవారు', 'Photo by')} />
      </>) : null}

      <T bold style={styles.label}>{w.video}</T>
      <T size={12.5} color={th.muted} style={{ marginBottom: 6 }}>{w.videoHint}</T>
      <TextInput value={video} onChangeText={setVideo} placeholder="https://youtu.be/…" placeholderTextColor={th.muted} autoCapitalize="none" autoCorrect={false}
        keyboardType="url" maxLength={300} style={[styles.input, { color: th.text, borderColor: video && !isYoutube(video) ? th.red : th.border, backgroundColor: th.card }]}
        accessibilityLabel={w.video} />
      {video && !isYoutube(video) ? <T size={12.5} color={th.red} style={{ marginTop: 4 }}>{w.badVideo}</T> : null}

      {error ? <T color={th.red} bold style={{ marginTop: 12 }}>{error}</T> : null}
      <Button title={busy ? w.wait : asAdmin ? (editId ? L('మార్పులు సేవ్ చేయండి', 'Save changes') : L('ప్రచురించండి', 'Publish')) : w.sendStory} icon="send" loading={busy} disabled={busy} onPress={submit} style={{ marginTop: 18 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  walletBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 12, padding: 12, marginTop: 12 },
  breakTick: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 12, padding: 12, marginTop: 16 },
  card: { borderRadius: 14, padding: 14, marginBottom: 10, borderWidth: 1.5 },
  row: { flexDirection: 'row', alignItems: 'center' },
  iconCircle: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  badge: { flexDirection: 'row', alignItems: 'center', borderRadius: 20, paddingVertical: 4, paddingHorizontal: 10, alignSelf: 'flex-start' },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  label: { marginTop: 18, marginBottom: 6 },
  sub: { marginTop: 10, marginBottom: 4 },
  input: { borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17 },
  preview: { width: '100%', height: 200, borderRadius: 12, marginTop: 8 },
  status: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
  note: { borderRadius: 10, padding: 10, marginTop: 10, marginBottom: 6 },
});
