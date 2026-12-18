/**
 * ✨ Quick news (admin / sub-admin, in the app): paste a WhatsApp message or add photos of a press note → Claude writes
 * the Telugu + English story → check it here → Approve & publish. Same server as the web admin "Quick news" tab.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiUploadFiles } from '../api/client';
import { Button, Chip, T } from '../components/ui';
import { useFont, useTheme } from '../theme';
import { useSettings } from '../store/settings';
import { pickPhoto } from './JournalistScreens';
import { NoteBox } from './AdminScreens';

type Kind = 'OFFICIAL' | 'REPORTER' | 'UNVERIFIED';
type Photo = { uri: string; name: string; type?: string };
interface Draft {
  notNews: boolean; articleId: string; costInr: number;
  te: { headline: string; story: string }; en: { headline: string; story: string };
  category: { nameEn: string; nameTe: string }; place: string; placeFound: boolean;
  needsVerification: boolean; verificationReason: string; missingInfo: string; notes: string[];
  heroImageUrl: string | null; sourceName: string;
}

const SOURCES = ['I&PR Anantapur', 'Anantapur Collectorate PRO', 'Sri Sathya Sai Collectorate PRO', 'Anantapur District Police',
  'Sri Sathya Sai District Police', 'MAVY NEWS reporter', 'WhatsApp group forward'];
const clip = (s: string, n: number) => { const w = s.trim().split(/\s+/); return w.length <= n ? s.trim() : w.slice(0, n).join(' ') + '…'; };
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const tell = (t: string) => (Platform.OS === 'web' ? window.alert(t) : Alert.alert('MAVY NEWS', t));
const ask = (t: string, yes: string, no: string) => Platform.OS === 'web' ? Promise.resolve(window.confirm(t))
  : new Promise<boolean>((res) => Alert.alert('MAVY NEWS', t, [{ text: no, style: 'cancel', onPress: () => res(false) }, { text: yes, onPress: () => res(true) }], { cancelable: true, onDismiss: () => res(false) }));
const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export function AdminQuickNewsScreen() {
  const th = useTheme();
  const font = useFont();
  const qc = useQueryClient();
  const lang = useSettings((s) => s.language);
  const L = (te: string, en: string) => (lang === 'te' ? te : en);

  const usage = useQuery({ queryKey: ['admin', 'quick-usage'], queryFn: () => api<{ keyConfigured: boolean; spentTodayInr: number; limitInr: number }>('/admin/quick-news/usage') });
  const [text, setText] = useState('');
  const [kind, setKind] = useState<Kind>('OFFICIAL');
  const [source, setSource] = useState('');
  const [url, setUrl] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [usePhoto, setUsePhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [done, setDone] = useState('');

  useEffect(() => { if (kind === 'UNVERIFIED') { setUsePhoto(false); if (!source.trim()) setSource('WhatsApp group forward'); } }, [kind]);

  const add = async (cam: boolean) => {
    if (photos.length >= 4) return tell(L('గరిష్ఠం 4 ఫోటోలు', 'Up to 4 photos'));
    const p = await pickPhoto(cam);
    if (p) setPhotos((x) => [...x, p].slice(0, 4));
  };

  const make = async () => {
    setError(''); setDone('');
    if (!text.trim() && !photos.length) return setError(L('మెసేజ్ పేస్ట్ చేయండి లేదా ఫోటో జత చేయండి', 'Paste the message or add a photo'));
    if (source.trim().length < 2) return setError(L('మూలం (Source) పేరు రాయండి', 'Write the source name'));
    if (url.trim() && !/^https?:\/\//i.test(url.trim())) return setError(L('లింక్ https:// తో మొదలవ్వాలి', 'The link must start with https://'));
    setBusy(true);
    try {
      const fields: Record<string, string> = { text, sourceKind: kind, sourceName: source.trim(), usePhoto: usePhoto ? 'true' : 'false' };
      if (url.trim()) fields.sourceUrl = url.trim();
      const r = await apiUploadFiles<Draft>('/admin/quick-news', fields, photos.map((p, i) => ({ ...p, name: `photo${i + 1}.jpg`, field: 'photos' })));
      if (r.notNews) { setError(L(`ℹ ఇది వార్త కాదని Claude చెప్పింది — పోస్ట్ చేయలేదు. ఖర్చు ₹${r.costInr.toFixed(2)}`, `ℹ Claude says this is not news — no post made. Cost ₹${r.costInr.toFixed(2)}`)); return; }
      setDraft(r); setText(''); setUrl(''); setPhotos([]); setUsePhoto(false);
      qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (e) { setError(errText(e)); } finally { setBusy(false); usage.refetch(); }
  };

  const input = [styles.input, { color: th.text, borderColor: th.border, backgroundColor: th.card, fontFamily: font() }];
  const u = usage.data;
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: th.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        {draft ? <DraftCard d={draft} onClose={(msg) => { setDraft(null); setDone(msg); qc.invalidateQueries({ queryKey: ['admin'] }); }} /> : null}
        {done ? <View style={[styles.ok, { backgroundColor: '#E7F6EC' }]}><T color="#14532D">{done}</T></View> : null}
        {!draft ? (
          <>
            <T size={13.5} color={th.muted} style={{ marginBottom: 6 }}>
              {L('WhatsApp మెసేజ్ పేస్ట్ చేయండి లేదా ప్రెస్ నోట్ ఫోటో జత చేయండి. Claude తెలుగు + ఇంగ్లీష్ వార్త రాస్తుంది; మీరు ఆమోదించే వరకు ఎవరికీ కనిపించదు.',
                'Paste the WhatsApp message or add a photo of the press note. Claude writes Telugu + English; nobody sees it until you approve.')}
            </T>
            {u ? (
              <T size={12.5} color={u.keyConfigured ? th.muted : th.red} style={{ marginBottom: 8 }}>
                {u.keyConfigured ? `💰 ${L('ఈరోజు', 'Today')}: ₹${u.spentTodayInr.toFixed(2)} / ₹${u.limitInr} · ${L('ఒక వార్తకు సుమారు ₹1.5–2', 'about ₹1.5–2 per post')}`
                  : L('🔑 Claude key ఇంకా పెట్టలేదు — కంప్యూటర్‌లో Admin → Auto News లో పెట్టండి.', '🔑 Claude key not set yet — add it on a computer: Admin → Auto News.')}
              </T>
            ) : null}

            <T bold style={styles.label}>{L('మెసేజ్', 'Message text')}</T>
            <TextInput value={text} onChangeText={setText} multiline maxLength={6000} textAlignVertical="top"
              placeholder={L('ఇక్కడ పేస్ట్ చేయండి (నొక్కి పట్టి → Paste)', 'Paste here (press and hold → Paste)')} placeholderTextColor={th.muted}
              style={[...input, { minHeight: 150 }]} accessibilityLabel="Message text" />

            <T bold style={styles.label}>{L('ఎక్కడి నుండి వచ్చింది? *', 'Where is it from? *')}</T>
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              <Chip label={L('🏛 అధికారిక ప్రెస్ నోట్', '🏛 Official press note')} active={kind === 'OFFICIAL'} onPress={() => setKind('OFFICIAL')} />
              <Chip label={L('✍ మా రిపోర్టర్', '✍ Our reporter')} active={kind === 'REPORTER'} onPress={() => setKind('REPORTER')} />
              <Chip label={L('⚠ ధృవీకరించని ఫార్వర్డ్', '⚠ Unverified forward')} active={kind === 'UNVERIFIED'} onPress={() => setKind('UNVERIFIED')} />
            </View>

            <T bold style={styles.label}>{L('మూలం పేరు * (వార్త కింద "మూలం:" గా)', 'Source name * (shown as "Source:")')}</T>
            <TextInput value={source} onChangeText={setSource} maxLength={120} placeholder="I&PR Anantapur" placeholderTextColor={th.muted} style={input} accessibilityLabel="Source name" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 6 }} keyboardShouldPersistTaps="handled">
              {SOURCES.map((s) => <Chip key={s} label={s} active={source === s} onPress={() => setSource(s)} />)}
            </ScrollView>

            <T bold style={styles.label}>{L('మూలం లింక్ (ఉంటే మాత్రమే)', 'Source link (only if there is one)')}</T>
            <TextInput value={url} onChangeText={setUrl} maxLength={500} autoCapitalize="none" keyboardType="url" placeholder="https://…" placeholderTextColor={th.muted} style={input} accessibilityLabel="Source link" />

            <T bold style={styles.label}>{L('ఫోటోలు, 4 వరకు (ప్రెస్ నోట్ ఫోటో కూడా సరే)', 'Photos, up to 4 (a photo of the press note is fine)')}</T>
            {photos.length ? (
              <View style={[styles.row, { flexWrap: 'wrap', marginBottom: 6 }]}>
                {photos.map((p, i) => (
                  <View key={p.uri} style={{ marginRight: 8, marginBottom: 8 }}>
                    <Image source={{ uri: p.uri }} style={styles.thumb} />
                    <Pressable onPress={() => setPhotos((x) => x.filter((_, j) => j !== i))} hitSlop={8} accessibilityLabel="Remove photo" style={styles.remove}>
                      <Ionicons name="close" size={14} color="#fff" />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
            <View style={styles.row}>
              <Button kind="outline" icon="camera-outline" title={L('కెమెరా', 'Camera')} style={{ flex: 1, marginRight: 8 }} onPress={() => add(true)} />
              <Button kind="outline" icon="images-outline" title={L('గ్యాలరీ', 'Gallery')} style={{ flex: 1 }} onPress={() => add(false)} />
            </View>
            <View style={[styles.row, { marginTop: 12, opacity: kind === 'UNVERIFIED' ? 0.5 : 1 }]}>
              <Switch value={usePhoto} onValueChange={setUsePhoto} disabled={kind === 'UNVERIFIED' || !photos.length} />
              <T size={13.5} style={{ flex: 1, marginLeft: 8 }}>{L('మొదటి ఫోటోను వార్తలో పెట్టండి (అధికారిక / మా ఫోటోలు మాత్రమే)', 'Use the first photo in the story (official or our own photos only)')}</T>
            </View>

            {error ? <T color={th.red} style={{ marginTop: 12 }}>{error}</T> : null}
            <Button title={busy ? L('⏳ Claude రాస్తోంది — 10–30 సెకన్లు', '⏳ Claude is writing — 10–30 seconds') : L('✨ వార్త తయారు చేయండి', '✨ Make news')}
              loading={false} disabled={busy || (u && !u.keyConfigured)} style={{ marginTop: 16 }} onPress={make} />
            {busy ? <ActivityIndicator color={th.green} style={{ marginTop: 12 }} /> : null}
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** The story Claude wrote: fix anything, then approve & publish, save, or reject. */
function DraftCard({ d, onClose }: { d: Draft; onClose: (msg: string) => void }) {
  const th = useTheme();
  const font = useFont();
  const lang = useSettings((s) => s.language);
  const L = (te: string, en: string) => (lang === 'te' ? te : en);
  const [teH, setTeH] = useState(d.te.headline);
  const [teS, setTeS] = useState(d.te.story);
  const [enH, setEnH] = useState(d.en.headline);
  const [enS, setEnS] = useState(d.en.story);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const input = [styles.input, { color: th.text, borderColor: th.border, backgroundColor: th.card }];

  const changed = teH !== d.te.headline || teS !== d.te.story || enH !== d.en.headline || enS !== d.en.story;
  const save = async () => {
    if (!changed) return;
    if ([teH, enH].some((x) => x.trim().length < 5) || [teS, enS].some((x) => x.trim().length < 10)) throw new Error(L('హెడ్‌లైన్, వార్త ఖాళీగా ఉండకూడదు', 'Headline and story cannot be empty'));
    await api(`/newsroom/articles/${d.articleId}`, { method: 'PATCH', body: { translations: [
      { language: 'te', headline: teH.trim(), summary: clip(teS, 100), body: teS.trim() },
      { language: 'en', headline: enH.trim(), summary: clip(enS, 100), body: enS.trim() },
    ] } });
  };
  const move = (action: string, note?: string) => api(`/newsroom/articles/${d.articleId}/transition`, { method: 'POST', body: note ? { action, note } : { action } });

  const publish = async () => {
    if (d.needsVerification && !(await ask(L('ఈ వార్తను ధృవీకరించారా?', 'Have you verified this news?'), L('అవును', 'Yes'), L('లేదు', 'No')))) return;
    if (!d.placeFound && !(await ask(L('ప్రాంతం దొరకలేదు — రాష్ట్ర స్థాయిలో ప్రచురించాలా?', 'No place found — publish at state level?'), L('అవును', 'Yes'), L('లేదు', 'No')))) return;
    setBusy(true);
    try {
      await save();
      for (const a of ['start_review', 'approve', 'publish']) await move(a);
      onClose(L('✔ ప్రచురించబడింది — యాప్‌లో, www.mavynews.com లో "MAVY Desk" పేరుతో కనిపిస్తుంది.', '✔ Published — now in the app and on www.mavynews.com as "MAVY Desk".'));
    } catch (e) { tell(errText(e)); setBusy(false); }
  };
  const saveOnly = async () => {
    setBusy(true);
    try { await save(); onClose(L('✔ సేవ్ అయింది — "వార్తల సమీక్ష" లో వేచి ఉంది.', '✔ Saved — it waits in "Review stories".')); }
    catch (e) { tell(errText(e)); setBusy(false); }
  };
  const reject = async (why: string) => {
    setRejecting(false); setBusy(true);
    try { await move('start_review'); await move('reject', why); onClose(L('✔ తిరస్కరించబడింది', '✔ Rejected')); }
    catch (e) { tell(errText(e)); setBusy(false); }
  };

  const warn = (t: string, bg: string, fg: string) => <View key={t} style={[styles.ok, { backgroundColor: bg }]}><T size={13.5} color={fg}>{t}</T></View>;
  return (
    <View>
      <T bold size={17}>{L('📝 వార్త సిద్ధం — మీ ఆమోదం కోసం', '📝 Draft ready — waiting for your approval')}</T>
      <T size={12.5} color={th.muted} style={{ marginVertical: 6 }}>
        ✍ MAVY Desk · 🏷 {lang === 'te' ? d.category.nameTe : d.category.nameEn} · 📍 {d.place} · {L('మూలం', 'Source')}: {d.sourceName} · ₹{d.costInr.toFixed(2)}
      </T>
      {d.needsVerification ? warn(`⚠ ${L('ధృవీకరణ అవసరం', 'Needs verification')}: ${d.verificationReason} — ${L('ఫోన్ చేసి నిర్ధారించుకోండి.', 'check by phone before approving.')}`, '#FDECEC', '#991B1B') : null}
      {d.missingInfo ? warn(`ℹ ${L('అస్పష్టం / లేనిది', 'Unclear / missing')}: ${d.missingInfo}`, '#FFF6E0', '#7A4D00') : null}
      {(d.notes || []).filter((n) => !/^NEEDS VERIFICATION|^Missing/.test(n)).map((n) => warn(`📍 ${n}`, '#FFF6E0', '#7A4D00'))}
      {d.heroImageUrl ? <Image source={{ uri: d.heroImageUrl }} style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 12, marginVertical: 8 }} /> : null}

      <T bold style={styles.label}>{L('తెలుగు హెడ్‌లైన్', 'Telugu headline')}</T>
      <TextInput value={teH} onChangeText={setTeH} maxLength={160} multiline style={[...input, { fontFamily: 'NotoSansTelugu_700Bold' }]} />
      <T bold style={styles.label}>{L('తెలుగు వార్త', 'Telugu story')} <T size={12} color={th.muted}>({words(teS)} {L('పదాలు', 'words')})</T></T>
      <TextInput value={teS} onChangeText={setTeS} maxLength={2000} multiline textAlignVertical="top" style={[...input, { minHeight: 140, fontFamily: 'NotoSansTelugu_400Regular' }]} />
      <T bold style={styles.label}>{L('ఇంగ్లీష్ హెడ్‌లైన్', 'English headline')}</T>
      <TextInput value={enH} onChangeText={setEnH} maxLength={160} multiline style={[...input, { fontFamily: font() }]} />
      <T bold style={styles.label}>{L('ఇంగ్లీష్ వార్త', 'English story')} <T size={12} color={th.muted}>({words(enS)} {L('పదాలు', 'words')})</T></T>
      <TextInput value={enS} onChangeText={setEnS} maxLength={2000} multiline textAlignVertical="top" style={[...input, { minHeight: 140, fontFamily: font() }]} />

      <Button icon="checkmark-circle-outline" title={L('ఆమోదించి ప్రచురించండి', 'Approve & publish')} loading={busy} disabled={busy} style={{ marginTop: 16 }} onPress={publish} />
      <View style={[styles.row, { marginTop: 10 }]}>
        <Button kind="outline" icon="save-outline" title={L('సేవ్ మాత్రమే', 'Save only')} disabled={busy} style={{ flex: 1, marginRight: 8 }} onPress={saveOnly} />
        <Button kind="danger" icon="close-circle-outline" title={L('తిరస్కరించు', 'Reject')} disabled={busy} style={{ flex: 1 }} onPress={() => setRejecting(true)} />
      </View>
      <NoteBox visible={rejecting} title={L('ఎందుకు తిరస్కరిస్తున్నారు?', 'Why reject?')} onCancel={() => setRejecting(false)} onSend={reject} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  label: { marginTop: 14, marginBottom: 6 },
  input: { borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  thumb: { width: 76, height: 76, borderRadius: 10 },
  remove: { position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center' },
  ok: { borderRadius: 10, padding: 10, marginTop: 8 },
});
