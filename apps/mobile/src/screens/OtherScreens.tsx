import { APP_VERSION } from '../appVersion';
import { liveUpdateLabel } from '../liveUpdate';
import React, { useEffect, useState } from 'react';
import { FeedList } from '../components/FeedList';
import { useFocusEffect } from '@react-navigation/native';
import { Alert, FlatList, Linking, Pressable, ScrollView, StyleSheet, TextInput, View, Switch } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { FlipDeck } from '../components/FlipDeck';
import { StoryPage } from '../components/StoryPage';
import { Button, Chip, EmptyState, ErrorState, FeedSkeleton, T } from '../components/ui';
import { useCategories, useFeed, useHistory, useJournalistMe, useMe } from '../api/hooks';
import { api, apiUpload, logout, saveLogin, useAuth, ApiError, serverUrl, switchServer, testServer } from '../api/client';
import type { ArticleCard } from '../api/types';
import { useFont, useTheme } from '../theme';
import { useName, useT } from '../i18n';
import { useSettings } from '../store/settings';
import { JournalistCard, pickPhoto } from './JournalistScreens';
import { Image } from 'expo-image';
import { ADMIN_ROLES } from './AdminScreens';

// ---------------- Saved (offline) ----------------
export function BookmarksScreen({ navigation }: any) {
  const th = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const saved = useSettings((s) => s.saved);
  const [h, setH] = useState(0);
  return (
    <View style={{ flex: 1, backgroundColor: th.bg, paddingTop: insets.top }}>
      <T bold size={22} style={{ paddingHorizontal: 16, paddingVertical: 8 }}>{t.bookmarks}</T>
      <View style={{ flex: 1 }} onLayout={(e) => setH(Math.round(e.nativeEvent.layout.height))}>
        {saved.length ? (
          <FlipDeck items={saved} height={h} keyOf={(a) => a.id}
            renderPage={(a, i) => <StoryPage a={a} height={h} index={i} total={saved.length} />} />
        ) : (
          <EmptyState icon="bookmark-outline" title={t.savedEmpty} hint={t.savedEmptyHint} />
        )}
      </View>
    </View>
  );
}

// ---------------- Videos (Phase 3) ----------------
export function VideosScreen({ navigation }: any) {
  const th = useTheme();
  const t = useT();
  const q = useFeed('videos');
  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      <FeedList query={q} mode="compact"
        empty={<EmptyState icon="videocam-outline" title={t.videosSoon} hint={t.videosSoonHint} action={{ title: t.readTop, onPress: () => navigation.navigate('Home') }} />} />
    </View>
  );
}

// ---------------- Login (phone OTP) ----------------
export function LoginScreen({ navigation }: any) {
  const th = useTheme();
  const t = useT();
  const font = useFont();
  const qc = useQueryClient();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'phone' | 'code' | 'name'>('phone');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const h = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(h);
  }, [wait]);

  const send = async () => {
    setError('');
    setBusy(true);
    try {
      await api('/auth/otp/request', { method: 'POST', body: { phone } });
      setStep('code');
      setWait(30);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setError('');
    setBusy(true);
    try {
      const r = await api<{ accessToken: string; refreshToken: string; isNewUser: boolean }>('/auth/otp/verify', { method: 'POST', body: { phone, code } });
      await saveLogin(r.accessToken, r.refreshToken);
      // Bring phone settings into the account, and account bookmarks onto the phone.
      const { places, language, mergeSaved } = useSettings.getState();
      const me = await api<any>('/me');
      if (places.length && !me.locations.length) await api('/me/locations', { method: 'PUT', body: { locationIds: places.map((p) => p.id) } });
      await api('/me', { method: 'PATCH', body: { language } });
      const serverSaved = await api<ArticleCard[]>(`/me/bookmarks?lang=${language}`).catch(() => []);
      mergeSaved(serverSaved);
      for (const a of useSettings.getState().saved) if (!serverSaved.some((x) => x.id === a.id)) api(`/me/bookmarks/${a.id}`, { method: 'PUT' }).catch(() => undefined);
      qc.invalidateQueries();
      if (!me.name) { setStep('name'); return; } // first time: ask the name shown with comments and stories
      navigation.goBack();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const input = [styles.input, { color: th.text, borderColor: th.border, backgroundColor: th.card, fontFamily: font() }];
  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 24 }} keyboardShouldPersistTaps="handled">
      <Ionicons name="phone-portrait-outline" size={48} color={th.green} />
      <T bold size={22} style={{ marginTop: 12 }}>{t.login}</T>
      <T color={th.muted} style={{ marginTop: 4, marginBottom: 20 }}>{t.loginHint}</T>
      {step === 'name' ? (
        <>
          <T bold size={14}>{t.name}</T>
          <TextInput value={fullName} onChangeText={setFullName} maxLength={80} placeholder={t.name} placeholderTextColor={th.muted}
            style={[...input, { marginTop: 8 }]} autoFocus accessibilityLabel={t.name} />
          <Button title={t.saveBtn} disabled={fullName.trim().length < 2} loading={busy} style={{ marginTop: 16 }} onPress={async () => {
            setBusy(true);
            await api('/me', { method: 'PATCH', body: { name: fullName.trim() } }).catch(() => undefined);
            setBusy(false);
            qc.invalidateQueries({ queryKey: ['me'] });
            navigation.goBack();
          }} />
          <Pressable onPress={() => navigation.goBack()} style={{ marginTop: 16, alignItems: 'center' }}><T color={th.muted}>{t.skip}</T></Pressable>
        </>
      ) : step === 'phone' ? (
        <>
          <T bold size={14}>{t.phone}</T>
          <View style={styles.row}>
            <View style={[styles.prefix, { borderColor: th.border, backgroundColor: th.card }]}><T bold>+91</T></View>
            <TextInput value={phone} onChangeText={(v) => setPhone(v.replace(/\D/g, '').slice(0, 10))} keyboardType="number-pad" maxLength={10}
              placeholder="98765 43210" placeholderTextColor={th.muted} style={[...input, { flex: 1 }]} autoFocus accessibilityLabel={t.phone} />
          </View>
          <Button title={t.sendOtp} onPress={send} loading={busy} disabled={!/^[6-9]\d{9}$/.test(phone)} style={{ marginTop: 16 }} />
        </>
      ) : (
        <>
          <T>{t.enterOtp} +91 {phone}</T>
          <TextInput value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" maxLength={6}
            textContentType="oneTimeCode" autoComplete="sms-otp" placeholder="● ● ● ●" placeholderTextColor={th.muted}
            style={[...input, { marginTop: 12, fontSize: 24, letterSpacing: 8, textAlign: 'center' }]} autoFocus accessibilityLabel="OTP" />
          <Button title={t.verify} onPress={verify} loading={busy} disabled={code.length < 4} style={{ marginTop: 16 }} />
          <Pressable disabled={wait > 0 || busy} onPress={send} style={{ marginTop: 16, alignItems: 'center' }}>
            <T color={wait > 0 ? th.muted : th.green}>{wait > 0 ? `${t.resendIn} ${wait}s` : t.resend}</T>
          </Pressable>
        </>
      )}
      {error ? <T color={th.red} style={{ marginTop: 14 }}>{error}</T> : null}
      {step !== 'name' && <Pressable onPress={() => navigation.replace('AdminLogin')} style={[styles.row, { marginTop: 36, justifyContent: 'center' }]} accessibilityRole="link">
        <Ionicons name="shield-checkmark-outline" size={18} color={th.muted} />
        <T color={th.muted} style={{ marginLeft: 6 }}>{useSettings.getState().language === 'te' ? 'అడ్మిన్ / సబ్-అడ్మిన్ లాగిన్ (ఈమెయిల్)' : 'Admin / sub-admin login (email)'}</T>
      </Pressable>}
    </ScrollView>
  );
}

// ---------------- Profile & settings ----------------
/** Round profile photo. A reporter's photo is printed on every news poster they share. */
function ProfilePhoto({ photo, canEdit, te, journalist, onChanged }: { photo: string | null; canEdit: boolean; te: boolean; journalist: boolean; onChanged: () => void }) {
  const th = useTheme();
  const [busy, setBusy] = useState(false);
  const L = (a: string, b: string) => (te ? a : b);
  const upload = async (fromCamera: boolean) => {
    const p = await pickPhoto(fromCamera);
    if (!p) return;
    setBusy(true);
    try {
      await apiUpload('/me/photo', {}, p);
      onChanged();
    } catch (e: any) {
      Alert.alert('MAVY NEWS', e?.message ?? L('ఫోటో అప్‌లోడ్ కాలేదు. మళ్లీ ప్రయత్నించండి.', 'Photo could not be uploaded. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  const choose = () => {
    const opts: any[] = [
      { text: L('కెమెరాతో తీయండి', 'Take a photo'), onPress: () => upload(true) },
      { text: L('గ్యాలరీ నుండి', 'Choose from gallery'), onPress: () => upload(false) },
    ];
    if (photo) opts.push({ text: L('ఫోటో తీసివేయండి', 'Remove photo'), style: 'destructive', onPress: async () => { await api('/me/photo', { method: 'DELETE' }).catch(() => undefined); onChanged(); } });
    opts.push({ text: L('రద్దు', 'Cancel'), style: 'cancel' });
    Alert.alert(L('మీ ఫోటో', 'Your photo'), journalist ? L('మీరు షేర్ చేసే ప్రతి వార్త పోస్టర్‌పై మీ ఫోటో కనిపిస్తుంది.', 'Your photo appears on every news poster you share.') : undefined, opts);
  };
  return (
    <View style={{ alignItems: 'center' }}>
      <Pressable disabled={!canEdit || busy} onPress={choose} accessibilityRole="button" accessibilityLabel={L('ఫోటో మార్చండి', 'Change photo')}>
        {photo ? (
          <Image source={{ uri: photo }} style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: th.border }} contentFit="cover" />
        ) : (
          <Ionicons name="person-circle" size={84} color={th.navy === th.header ? th.navy : th.muted} />
        )}
        {canEdit ? (
          <View style={{ position: 'absolute', right: 0, bottom: 2, width: 28, height: 28, borderRadius: 14, backgroundColor: th.green, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: th.card }}>
            <Ionicons name={busy ? 'hourglass-outline' : 'camera'} size={14} color="#fff" />
          </View>
        ) : null}
      </Pressable>
      {canEdit && !photo && journalist ? (
        <T size={12.5} color={th.green} style={{ marginTop: 4, textAlign: 'center' }}>
          {L('మీ ఫోటో జోడించండి — మీ వార్త పోస్టర్‌లపై కనిపిస్తుంది', 'Add your photo — it shows on your news posters')}
        </T>
      ) : null}
    </View>
  );
}

export function ProfileScreen({ navigation }: any) {
  const th = useTheme();
  const t = useT();
  const name = useName();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const loggedIn = useAuth((s) => s.loggedIn);
  const me = useMe();
  const { language, setLanguage, theme, setTheme, places } = useSettings();
  const [editing, setEditing] = useState(false);
  const [newName, setNewName] = useState('');
  const [devTaps, setDevTaps] = useState(0); // hidden technical settings for the developer
  const journalist = useJournalistMe();
  // opening Profile always shows the latest journalist status and name
  useFocusEffect(React.useCallback(() => { if (loggedIn) { journalist.refetch(); me.refetch(); } }, [loggedIn]));
  const nameLocked = !!journalist.data?.level; // verified journalist name = their byline; only the admin can change it
  const isAdmin = loggedIn && !!me.data?.sessionRole && ADMIN_ROLES.includes(me.data.sessionRole);

  const L = (teText: string, en: string) => (language === 'te' ? teText : en);
  const changeLanguage = (l: 'te' | 'en') => {
    setLanguage(l);
    if (loggedIn) api('/me', { method: 'PATCH', body: { language: l } }).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ['feed'] });
  };
  const confirm = (msg: string, onYes: () => void) =>
    Alert.alert(t.appName, msg, [{ text: t.cancel, style: 'cancel' }, { text: t.confirm, style: 'destructive', onPress: onYes }]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ paddingTop: insets.top + 12, padding: 16, paddingBottom: 40 }}>
      <View style={[styles.card, { backgroundColor: th.card, alignItems: 'center' }]}>
        <ProfilePhoto
          photo={loggedIn ? (me.data as any)?.photoUrl ?? null : null}
          canEdit={loggedIn && !!me.data}
          te={language === 'te'}
          journalist={!!journalist.data?.level}
          onChanged={() => { me.refetch(); qc.invalidateQueries({ queryKey: ['feed'] }); }}
        />
        {loggedIn && me.data ? (
          editing ? (
            <View style={{ width: '100%', marginTop: 8 }}>
              <TextInput value={newName} onChangeText={setNewName} placeholder={t.name} placeholderTextColor={th.muted} maxLength={80}
                style={[styles.input, { color: th.text, borderColor: th.border }]} autoFocus />
              <Button title={t.saveBtn} style={{ marginTop: 8 }} onPress={async () => {
                await api('/me', { method: 'PATCH', body: { name: newName.trim() } }).catch(() => undefined);
                setEditing(false);
                me.refetch();
              }} />
            </View>
          ) : (
            <Pressable disabled={nameLocked} onPress={() => { setNewName(me.data!.name ?? ''); setEditing(true); }} style={styles.row}>
              <T bold size={18} style={{ marginTop: 6 }}>{me.data.name || t.name}</T>
              <Ionicons name={nameLocked ? 'checkmark-circle' : 'create-outline'} size={18} color={nameLocked ? th.green : th.muted} style={{ marginLeft: 6, marginTop: 6 }} />
            </Pressable>
          )
        ) : null}
        {loggedIn && me.data ? <T color={th.muted}>{isAdmin ? me.data.email : (me.data.phone ?? '').replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2')}</T> : null}
        {loggedIn && me.isError ? <ErrorState error={me.error} onRetry={() => me.refetch()} /> : null}
        {!loggedIn && (
          <>
            <T bold size={17} style={{ marginTop: 6 }}>{t.guest}</T>
            <T color={th.muted} style={{ textAlign: 'center', marginVertical: 8 }}>{t.loginHint}</T>
            <Button title={t.login} icon="call-outline" onPress={() => navigation.navigate('Login')} style={{ alignSelf: 'stretch' }} />
          </>
        )}
      </View>

      {isAdmin ? (
        <Pressable onPress={() => navigation.navigate('Admin')} accessibilityRole="button"
          style={({ pressed }) => [styles.card, styles.row, { backgroundColor: th.navy, opacity: pressed ? 0.85 : 1 }]}>
          <Ionicons name="shield-checkmark" size={26} color="#fff" />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <T bold size={17} color="#fff">{language === 'te' ? 'అడ్మిన్ ప్యానెల్' : 'Admin panel'}</T>
            <T size={12.5} color="#C9D3E3">{language === 'te' ? 'వార్తల సమీక్ష · దరఖాస్తులు · జర్నలిస్టులు · సబ్-అడ్మిన్లు' : 'Review · Requests · Journalists · Sub-admins'}</T>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#fff" />
        </Pressable>
      ) : (
        <JournalistCard navigation={navigation} />
      )}

      {/* settings, grouped by type */}
      <Group title={L('నా వార్తలు', 'My news')}>
        <GRow icon="location-outline" label={t.myPlaces} value={places.length ? places.map(name).join(', ') : t.allPlaces} onPress={() => navigation.navigate('Places')} />
        {loggedIn && <GRow icon="pricetags-outline" label={t.myTopics} value={me.data?.categories.map(name).join(', ')} onPress={() => navigation.navigate('Topics')} />}
        <GRow icon="bookmark-outline" label={L('సేవ్ చేసిన వార్తలు', 'Saved stories')} onPress={() => navigation.navigate('Bookmarks')} />
        {loggedIn && <GRow icon="time-outline" label={t.history} onPress={() => navigation.navigate('History')} />}
      </Group>

      <Group title={L('యాప్ సెట్టింగ్స్', 'App settings')}>
        <View style={styles.gItem}>
          <T bold size={14} style={{ marginBottom: 8 }}>{t.language}</T>
          <View style={styles.row}>
            <Chip label="తెలుగు" active={language === 'te'} onPress={() => changeLanguage('te')} />
            <Chip label="English" active={language === 'en'} onPress={() => changeLanguage('en')} />
          </View>
        </View>
        {loggedIn && me.data ? (
          <View style={[styles.row, styles.gItem]}>
            <Ionicons name="notifications-outline" size={22} color={th.green} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <T bold>{L('బ్రేకింగ్ న్యూస్ అలర్ట్‌లు', 'Breaking news alerts')}</T>
              <T size={13} color={th.muted}>{L('ముఖ్యమైన వార్తలు వెంటనే ఫోన్‌కు', 'Important news on your phone at once')}</T>
            </View>
            <Switch value={me.data.notifyBreaking !== false} trackColor={{ true: th.green, false: th.border }}
              onValueChange={async (v) => { await api('/me', { method: 'PATCH', body: { notifyBreaking: v } }).catch(() => undefined); me.refetch(); }} />
          </View>
        ) : null}
        <View style={styles.gItem}>
          <T bold size={14} style={{ marginBottom: 8 }}>{t.theme}</T>
          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            <Chip label={t.themeSystem} active={theme === 'system'} onPress={() => setTheme('system')} />
            <Chip label={t.themeLight} active={theme === 'light'} onPress={() => setTheme('light')} />
            <Chip label={t.themeDark} active={theme === 'dark'} onPress={() => setTheme('dark')} />
          </View>
        </View>
      </Group>

      <Group title={L('ఖాతా', 'Account')}>
        {loggedIn && <GRow icon="refresh-outline" label={t.resetPersonal} onPress={() => confirm(t.resetConfirm, async () => {
          await api('/me/personalization', { method: 'DELETE' }).catch(() => undefined);
          qc.invalidateQueries();
        })} />}
        {!isAdmin ? (
          <GRow icon="shield-checkmark-outline" label={L('అడ్మిన్ / సబ్-అడ్మిన్ లాగిన్', 'Admin / sub-admin login')}
            value={L('యూజర్‌నేమ్, పాస్‌వర్డ్‌తో', 'With username and password')} onPress={() => navigation.navigate('AdminLogin')} />
        ) : null}
        {loggedIn && <GRow icon="log-out-outline" label={t.logout} onPress={async () => { await logout(); qc.clear(); }} />}
        {loggedIn && <GRow icon="trash-outline" label={t.deleteAccount} danger onPress={() => confirm(t.deleteConfirm, async () => {
          await api('/me', { method: 'DELETE' }).catch(() => undefined);
          useSettings.getState().reset();
          await logout();
          qc.clear();
        })} />}
      </Group>

      <Group title={L('సహాయం & సంప్రదించండి', 'Help & contact')}>
        <ContactSection te={language === 'te'} />
      </Group>
      {devTaps >= 7 ? <ServerSetting /> : null}
      <Pressable onPress={() => setDevTaps((n) => n + 1)} accessibilityRole="text">
        <T size={12} color={th.muted} style={{ textAlign: 'center', marginTop: 20 }}>
          MAVY TECH SOLUTIONS PVT LTD · {t.version} {APP_VERSION} {liveUpdateLabel()}
        </T>
      </Pressable>
    </ScrollView>
  );
}

/** Lets a tester point the installed app at their own computer's server. */
export function ServerSetting() {
  const th = useTheme();
  const t = useT();
  const qc = useQueryClient();
  const [url, setUrl] = useState(serverUrl());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    let u = url.trim();
    if (!/^https?:\/\//.test(u)) u = `http://${u}`;
    if (!/:\d+$/.test(u.replace(/\/$/, '')) && u.startsWith('http://')) u = `${u.replace(/\/$/, '')}:4000`;
    setUrl(u);
    setBusy(true);
    const err = await testServer(u);
    setBusy(false);
    if (err) return setMsg({ ok: false, text: err });
    await switchServer(u);
    qc.clear();
    setMsg({ ok: true, text: t.serverOk });
  };
  return (
    <Section title={t.server}>
      <T size={12} color={th.muted}>{t.serverHint}</T>
      <TextInput value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url"
        style={[styles.input, { color: th.text, borderColor: th.border, fontSize: 15 }]} accessibilityLabel={t.server} />
      <Button title={t.testSave} kind="outline" icon="wifi-outline" loading={busy} onPress={save} style={{ marginTop: 8 }} />
      {msg ? <T color={msg.ok ? th.green : th.red} style={{ marginTop: 6 }}>{msg.text}</T> : null}
    </Section>
  );
}

const CONTACT_EMAIL = 'mavytechsolutions@gmail.com';
const SITE = 'https://www.mavynews.com';

/** "Contact us" — required by Google Play for news apps. Visible to everyone, logged in or not. */
function ContactSection({ te }: { te: boolean }) {
  const th = useTheme();
  const open = (url: string) => Linking.openURL(url).catch(() => Alert.alert(te ? 'సంప్రదించండి' : 'Contact us', url.replace('mailto:', '')));
  const line = (icon: any, label: string, value: string, url: string) => (
    <Pressable onPress={() => open(url)} accessibilityRole="link" style={({ pressed }) => [styles.row, { paddingVertical: 8, opacity: pressed ? 0.7 : 1 }]}>
      <Ionicons name={icon} size={20} color={th.green} />
      <View style={{ flex: 1, marginLeft: 10 }}>
        <T size={12.5} color={th.muted}>{label}</T>
        <T bold color={th.text} selectable>{value}</T>
      </View>
      <Ionicons name="open-outline" size={16} color={th.muted} />
    </Pressable>
  );
  return (
    <View style={styles.gItem}>
      <T size={13} color={th.muted} style={{ marginBottom: 4 }}>
        {te ? 'ప్రశ్నలు, వార్తా సమాచారం, సవరణలు లేదా ఫిర్యాదుల కోసం.' : 'For questions, news tips, corrections or complaints.'}
      </T>
      {line('mail-outline', te ? 'ఈమెయిల్' : 'Email', CONTACT_EMAIL, `mailto:${CONTACT_EMAIL}?subject=MAVY%20NEWS`)}
      {line('globe-outline', te ? 'వెబ్‌సైట్' : 'Website', 'www.mavynews.com', `${SITE}/contact`)}
      {line('alert-circle-outline', te ? 'ఫిర్యాదులు' : 'Grievances', te ? 'ఫిర్యాదుల పేజీ' : 'Grievance page', `${SITE}/grievance`)}
      {line('document-text-outline', te ? 'గోప్యతా విధానం' : 'Privacy policy', 'www.mavynews.com/privacy', `${SITE}/privacy`)}
      <T size={12} color={th.muted} style={{ marginTop: 6 }}>
        {te ? 'ప్రచురణకర్త: MAVY NEWS — MAVY TECH SOLUTIONS PVT LTD, అనంతపురం, ఆంధ్రప్రదేశ్' : 'Publisher: MAVY NEWS — MAVY TECH SOLUTIONS PVT LTD, Anantapur, Andhra Pradesh'}
      </T>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const th = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: th.card }]}>
      <T bold size={15} style={{ marginBottom: 8 }}>{title}</T>
      {children}
    </View>
  );
}

/** A group of settings of one type: small heading, then one card with the rows inside. */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const th = useTheme();
  const items = React.Children.toArray(children).filter(Boolean);
  if (!items.length) return null;
  return (
    <View style={{ marginTop: 10 }}>
      <T bold size={13} color={th.muted} style={{ marginLeft: 6, marginBottom: 6 }}>{title}</T>
      <View style={[styles.card, { backgroundColor: th.card, paddingVertical: 2 }]}>
        {items.map((c, i) => <View key={i} style={i ? [styles.gLine, { borderColor: th.border }] : undefined}>{c}</View>)}
      </View>
    </View>
  );
}

function GRow({ icon, label, value, onPress, danger }: { icon: any; label: string; value?: string; onPress: () => void; danger?: boolean }) {
  const th = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.row, styles.gItem, { opacity: pressed ? 0.6 : 1 }]}>
      <Ionicons name={icon} size={22} color={danger ? th.red : th.green} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <T bold color={danger ? th.red : th.text}>{label}</T>
        {value ? <T size={13} color={th.muted} numberOfLines={1}>{value}</T> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={th.muted} />
    </Pressable>
  );
}

function Row({ icon, label, value, onPress, danger }: { icon: any; label: string; value?: string; onPress: () => void; danger?: boolean }) {
  const th = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.card, styles.row, { backgroundColor: th.card, opacity: pressed ? 0.8 : 1 }]}>
      <Ionicons name={icon} size={22} color={danger ? th.red : th.green} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <T bold color={danger ? th.red : th.text}>{label}</T>
        {value ? <T size={13} color={th.muted} numberOfLines={1}>{value}</T> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={th.muted} />
    </Pressable>
  );
}

// ---------------- Followed topics ----------------
export function TopicsScreen({ navigation }: any) {
  const th = useTheme();
  const t = useT();
  const name = useName();
  const qc = useQueryClient();
  const cats = useCategories();
  const me = useMe();
  const [picked, setPicked] = useState<string[] | null>(null);
  const current = picked ?? me.data?.categories.map((c) => c.id) ?? [];
  if (!cats.data || !me.data) return <FeedSkeleton count={1} />;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 16 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cats.data.filter((c) => !c.isVirtual).map((c) => (
          <Chip key={c.id} label={name(c)} active={current.includes(c.id)}
            onPress={() => setPicked(current.includes(c.id) ? current.filter((x) => x !== c.id) : [...current, c.id])} />
        ))}
      </View>
      <Button title={t.saveBtn} style={{ marginTop: 20 }} onPress={async () => {
        await api('/me/categories', { method: 'PUT', body: { categoryIds: current } }).catch(() => undefined);
        qc.invalidateQueries({ queryKey: ['me'] });
        qc.invalidateQueries({ queryKey: ['feed'] });
        navigation.goBack();
      }} />
    </ScrollView>
  );
}

// ---------------- Reading history ----------------
export function HistoryScreen({ navigation }: any) {
  const th = useTheme();
  const t = useT();
  const q = useHistory();
  const [h, setH] = useState(0);
  if (q.isPending) return <FeedSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const list = q.data ?? [];
  return (
    <View style={{ flex: 1, backgroundColor: th.bg }} onLayout={(e) => setH(Math.round(e.nativeEvent.layout.height))}>
      {list.length ? (
        <FlipDeck items={list} height={h} keyOf={(a) => a.id} onRefresh={() => { q.refetch(); }} refreshing={q.isRefetching}
          renderPage={(a, i) => <StoryPage a={a} height={h} index={i} total={list.length} />} />
      ) : (
        <EmptyState icon="time-outline" title={t.history} hint={t.historyEmpty} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, padding: 14, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center' },
  gItem: { paddingVertical: 12 },
  gLine: { borderTopWidth: StyleSheet.hairlineWidth },
  input: { borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 18, marginTop: 6 },
  prefix: { borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 14, marginRight: 8, marginTop: 6 },
});
