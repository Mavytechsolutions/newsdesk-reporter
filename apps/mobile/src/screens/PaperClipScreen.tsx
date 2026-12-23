/**
 * 📰 Paper clippings (admin, experimental): type a headline, optional bullet points and the matter, add a logo and a
 * photo, and the app draws a newspaper-cutting style picture (like an e-paper clipping) to share on WhatsApp.
 * Nothing is posted to the news feed. The last logo, place and source line are remembered on this phone.
 */
import React, { useRef, useState } from 'react';
import { LOGO_FULL } from '../components/Logo';
import { Alert, Image as RNImage, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { apiUpload } from '../api/client';
import { Button, Chip, T } from '../components/ui';
import { useTheme } from '../theme';
import { useSettings } from '../store/settings';
import { pickPhoto } from './JournalistScreens';
import { captureAndShare } from '../share/capture';

/** remembered between clippings: the logo (kept on our server so it never disappears), place and source line */
const useClipPrefs = create<{ logo: string | null; place: string; source: string; set: (p: Partial<{ logo: string | null; place: string; source: string }>) => void }>()(
  persist((set) => ({ logo: null, place: '', source: 'www.mavynews.com', set: (p) => set(p) }), {
    name: 'mavy-paper-clip', storage: createJSONStorage(() => AsyncStorage),
  }),
);

const BLUE = '#1E9AD6';
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function PaperClipScreen() {
  const th = useTheme();
  const te = useSettings((s) => s.language) === 'te';
  const L = (a: string, b: string) => (te ? a : b);
  const prefs = useClipPrefs();
  const [headline, setHeadline] = useState('');
  const [bullets, setBullets] = useState('');
  const [matter, setMatter] = useState('');
  const [photo, setPhoto] = useState<{ uri: string; name: string; type: string } | null>(null);
  const [photoRatio, setPhotoRatio] = useState(4 / 3);
  const [logoRatio, setLogoRatio] = useState(3);
  const [busy, setBusy] = useState('');
  const ref = useRef<any>(null);

  const tell = (m: string) => (Platform.OS === 'web' ? window.alert(m) : Alert.alert('MAVY NEWS', m));

  const chooseLogo = async () => {
    const p = await pickPhoto(false);
    if (!p) return;
    setBusy('logo');
    try {
      // keep the logo on our server, so it is still there next time (phone picker files can vanish)
      const r = await apiUpload<{ url: string }>('/newsroom/media', {}, p);
      prefs.set({ logo: r.url });
    } catch (e) { tell((e as Error).message); } finally { setBusy(''); }
  };
  const choosePhoto = async (cam: boolean) => {
    const p = await pickPhoto(cam);
    if (p) setPhoto(p);
  };

  const share = async (via: 'whatsapp' | 'any') => {
    if (headline.trim().length < 3) return tell(L('హెడ్‌లైన్ రాయండి', 'Write the headline'));
    if (matter.trim().length < 10) return tell(L('మేటర్ రాయండి', 'Write the matter'));
    setBusy('share');
    try {
      await new Promise((r) => setTimeout(r, 150));
      await captureAndShare(ref, '— MAVY NEWS', headline.trim(), via);
    } catch (e) { tell((e as Error).message); } finally { setBusy(''); }
  };

  const points = bullets.split('\n').map((x) => x.replace(/^[\s•*\-–]+/, '').trim()).filter(Boolean);
  const input = [styles.input, { color: th.text, borderColor: th.border, backgroundColor: th.card }];
  const font = (bold?: boolean) => ({ fontFamily: bold ? 'NotoSansTelugu_700Bold' : 'NotoSansTelugu_400Regular' });

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: th.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <T size={13} color={th.muted} style={{ marginBottom: 8 }}>
          {L('ప్రయోగం: పేపర్ కటింగ్ లాంటి చిత్రం తయారు చేసి షేర్ చేయండి. ఇది న్యూస్ ఫీడ్‌లో పోస్ట్ కాదు.',
            'Experimental: makes a newspaper-cutting style picture to share. It is not posted in the news feed.')}
        </T>

        <T bold style={styles.label}>{L('లోగో', 'Logo')}</T>
        <View style={styles.row}>
          {prefs.logo ? <Image source={{ uri: prefs.logo }} style={{ width: 120, height: 40, marginRight: 10 }} contentFit="contain" /> : null}
          <Button kind="outline" icon="image-outline" title={busy === 'logo' ? L('అప్‌లోడ్…', 'Uploading…') : prefs.logo ? L('లోగో మార్చండి', 'Change logo') : L('లోగో జత చేయండి', 'Add logo')}
            disabled={!!busy} onPress={chooseLogo} style={{ flex: 1 }} />
          {prefs.logo ? <Chip label={L('తీసివేయి', 'Remove')} active={false} onPress={() => prefs.set({ logo: null })} /> : null}
        </View>

        <T bold style={styles.label}>{L('హెడ్‌లైన్ *', 'Headline *')}</T>
        <TextInput value={headline} onChangeText={(v) => setHeadline(v.replace(/\s*\n\s*/g, ' '))} multiline maxLength={120} style={[...input, font(true)]} placeholderTextColor={th.muted}
          placeholder={L('ఉదా: మద్యం పాలసీకి తూట్లు!', 'e.g. Liquor policy flouted!')} />

        <T bold style={styles.label}>{L('ముఖ్యాంశాలు (ఉంటే) — ఒక్కో లైన్‌లో ఒకటి', 'Bullet points (optional) — one per line')}</T>
        <TextInput value={bullets} onChangeText={setBullets} multiline maxLength={600} textAlignVertical="top" style={[...input, font(), { minHeight: 90 }]} placeholderTextColor={th.muted}
          placeholder={L('ఎమ్మార్పీకి మించి రూ.10 అదనపు వసూళ్లు\nఅధికారుల పర్యవేక్షణపై ప్రశ్నలు', 'Rs.10 above MRP collected\nQuestions on officials')} />

        <T bold style={styles.label}>{L('మేటర్ *', 'Matter *')}</T>
        <TextInput value={matter} onChangeText={setMatter} multiline maxLength={2500} textAlignVertical="top" style={[...input, font(), { minHeight: 150 }]} placeholderTextColor={th.muted}
          placeholder={L('వార్త వివరాలు…', 'The story…')} />

        <T bold style={styles.label}>{L('ఫోటో', 'Photo')}</T>
        <View style={styles.row}>
          <Button kind="outline" icon="camera-outline" title={L('కెమెరా', 'Camera')} onPress={() => choosePhoto(true)} style={{ flex: 1, marginRight: 8 }} />
          <Button kind="outline" icon="images-outline" title={L('గ్యాలరీ', 'Gallery')} onPress={() => choosePhoto(false)} style={{ flex: 1 }} />
        </View>
        {photo ? <Chip label={L('ఫోటో తీసివేయి', 'Remove photo')} active={false} onPress={() => setPhoto(null)} /> : null}

        <View style={[styles.row, { marginTop: 4 }]}>
          <View style={{ flex: 1, marginRight: 8 }}>
            <T bold style={styles.label}>{L('ఊరు', 'Place')}</T>
            <TextInput value={prefs.place} onChangeText={(v) => prefs.set({ place: v })} maxLength={40} style={[...input, font()]} placeholder={L('అనంతపురం', 'Anantapur')} placeholderTextColor={th.muted} />
          </View>
          <View style={{ flex: 1 }}>
            <T bold style={styles.label}>{L('కింద లైన్', 'Bottom line')}</T>
            <TextInput value={prefs.source} onChangeText={(v) => prefs.set({ source: v })} maxLength={50} autoCapitalize="none" style={input} placeholderTextColor={th.muted} />
          </View>
        </View>

        <T bold style={[styles.label, { marginTop: 18 }]}>{L('చిత్రం ఇలా కనిపిస్తుంది', 'The picture will look like this')}</T>

        {/* ===== the clipping (this view is turned into the picture) ===== */}
        <View ref={ref} collapsable={false} style={styles.paper}>
          <View style={{ alignItems: 'center', marginBottom: 10 }}>
            {prefs.logo ? (
              <RNImage source={{ uri: prefs.logo }} resizeMode="contain" style={{ width: '62%', aspectRatio: logoRatio }}
                onLoad={(e: any) => { const s = e?.nativeEvent?.source; if (s?.width && s?.height) setLogoRatio(s.width / s.height); }} />
            ) : (
              <RNImage source={LOGO_FULL} resizeMode="contain" style={{ width: '62%', aspectRatio: 800 / 401 }} />
            )}
          </View>
          <View style={styles.box}>
            <T bold size={25} color="#111" style={[font(true), { lineHeight: 38, textAlign: 'center' }]}>{headline || L('హెడ్‌లైన్ ఇక్కడ', 'Headline here')}</T>
            {points.length ? (
              <View style={styles.bullets}>
                {points.map((p, i) => (
                  <View key={i} style={[styles.bulletRow, i < points.length - 1 && styles.bulletLine]}>
                    <T bold color="#fff" size={15} style={{ marginRight: 8, lineHeight: 26 }}>●</T>
                    <T color="#fff" size={15} style={[font(true), { flex: 1, lineHeight: 26 }]}>{p}</T>
                  </View>
                ))}
              </View>
            ) : null}
            {photo ? (
              <RNImage source={{ uri: photo.uri }} resizeMode="cover" style={[styles.photo, { aspectRatio: Math.max(1, Math.min(2, photoRatio)) }]}
                onLoad={(e: any) => { const s = e?.nativeEvent?.source; if (s?.width && s?.height) setPhotoRatio(s.width / s.height); }} />
            ) : null}
            <T size={15} color="#111" style={[font(), { lineHeight: 27, marginTop: 10, textAlign: 'justify' }]}>
              {matter || L('వార్త వివరాలు ఇక్కడ కనిపిస్తాయి…', 'The story appears here…')}
              {prefs.place ? <T bold size={15} color="#0B4A8B" style={font(true)}>{`  - ${prefs.place} (MAVY NEWS)`}</T> : null}
            </T>
          </View>
          <T bold size={17} color="#111" style={[font(true), { textAlign: 'center', marginTop: 14 }]}>
            {[today(), prefs.place].filter(Boolean).join(' | ')}{' | MAVY NEWS'}
          </T>
          {prefs.source ? <T size={13} color="#333" style={{ textAlign: 'center', marginTop: 2 }}>Source: {prefs.source}</T> : null}
        </View>

        <Button icon="logo-whatsapp" title={busy === 'share' ? L('తయారవుతోంది…', 'Making…') : L('వాట్సాప్‌లో పంపండి', 'Send on WhatsApp')} disabled={!!busy} onPress={() => share('whatsapp')} style={{ marginTop: 16 }} />
        <Button kind="outline" icon="share-social-outline" title={L('ఇతర యాప్‌లు / సేవ్', 'Other apps / save')} disabled={!!busy} onPress={() => share('any')} style={{ marginTop: 10 }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  label: { marginTop: 12, marginBottom: 6 },
  input: { borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
  paper: { backgroundColor: '#fff', padding: 14, borderRadius: 4 },
  box: { borderWidth: 2, borderColor: '#2B5D9B', borderRadius: 18, padding: 12 },
  bullets: { backgroundColor: BLUE, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8, marginTop: 10 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 4 },
  bulletLine: { borderBottomWidth: 1, borderColor: 'rgba(255,255,255,0.6)' },
  photo: { width: '100%', borderRadius: 14, marginTop: 10, borderWidth: 3, borderColor: '#9CA3AF' },
});
