/**
 * Journalist wallet (points → wallet → withdraw to UPI) and the office's side
 * (withdrawal requests: pay from your UPI app, then mark Paid with the reference; and the points rules).
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api/client';
import { Button, Chip, EmptyState, ErrorState, T } from '../components/ui';
import { useTheme } from '../theme';
import { useSettings } from '../store/settings';

const NAVY = '#0B1F3A';
const RED = '#D7262E';
const GREEN = '#15803D';
const rs = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const when = (d: string, te: boolean) => new Date(d).toLocaleString(te ? 'te-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

interface Withdrawal { id: string; amountPaise: number; upiId: string; upiName: string; status: 'PENDING' | 'PAID' | 'REJECTED'; utr: string | null; note: string | null; createdAt: string; decidedAt: string | null }
interface Wallet {
  points: number; pointsValuePaise: number; walletPaise: number; pointsPerRupee: number; minWithdrawPaise: number;
  pending: Withdrawal | null; lastUpi: { upiId: string; upiName: string } | null;
  history: { id: string; type: 'CLAIM' | 'WITHDRAW' | 'REFUND'; points: number | null; amountPaise: number; balancePaise: number; createdAt: string }[];
  withdrawals: Withdrawal[];
}

function useL() {
  const te = useSettings((s) => s.language) === 'te';
  return { te, L: (a: string, b: string) => (te ? a : b) };
}

const STATUS = {
  PENDING: { te: '⏳ ఆఫీస్ చెల్లించాల్సి ఉంది', en: '⏳ Waiting for the office', color: '#B45309' },
  PAID: { te: '✅ చెల్లించారు', en: '✅ Paid', color: GREEN },
  REJECTED: { te: '❌ తిరస్కరించారు — డబ్బు వాలెట్‌కు తిరిగి వచ్చింది', en: '❌ Rejected — money back in wallet', color: RED },
};

// ---------- journalist: my wallet ----------
export function WalletScreen() {
  const th = useTheme();
  const qc = useQueryClient();
  const { te, L } = useL();
  const q = useQuery({ queryKey: ['wallet'], queryFn: () => api<Wallet>('/journalist/wallet') });
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(false);
  const [amount, setAmount] = useState('');
  const [upiId, setUpiId] = useState('');
  const [upiName, setUpiName] = useState('');
  const [error, setError] = useState('');
  const w = q.data;
  useEffect(() => { if (w?.lastUpi && !upiId) { setUpiId(w.lastUpi.upiId); setUpiName(w.lastUpi.upiName); } }, [w?.lastUpi]);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!w) return <ActivityIndicator color={th.green} style={{ margin: 40 }} />;
  const refresh = () => { qc.invalidateQueries({ queryKey: ['wallet'] }); qc.invalidateQueries({ queryKey: ['journalist'] }); };

  const claim = () => Alert.alert(
    L('పాయింట్లు వాలెట్‌కు', 'Move points to wallet'),
    L(`${w.points} పాయింట్లు = ${rs(w.pointsValuePaise)} వాలెట్‌కు వెళ్తుంది (${w.pointsPerRupee} పాయింట్లు = ₹1). తర్వాత మార్చలేరు.`,
      `${w.points} points = ${rs(w.pointsValuePaise)} will go to your wallet (${w.pointsPerRupee} points = ₹1). This cannot be undone.`),
    [{ text: L('వద్దు', 'Cancel'), style: 'cancel' }, {
      text: L('అవును, మార్చండి', 'Yes, move'), onPress: async () => {
        setBusy(true);
        try { const r = await api<{ addedPaise: number }>('/journalist/wallet/claim', { method: 'POST', body: {} }); Alert.alert('✔', L(`${rs(r.addedPaise)} వాలెట్‌కు జమ అయ్యింది`, `${rs(r.addedPaise)} added to your wallet`)); refresh(); }
        catch (e) { Alert.alert('', errText(e)); } finally { setBusy(false); }
      },
    }]);

  const withdraw = async () => {
    setError('');
    const n = Number(amount.replace(/[^0-9.]/g, ''));
    if (!n) return setError(L('మొత్తం రాయండి', 'Enter the amount'));
    if (n * 100 > w.walletPaise) return setError(L(`మీ వాలెట్‌లో ${rs(w.walletPaise)} మాత్రమే ఉంది`, `Your wallet has only ${rs(w.walletPaise)}`));
    if (n * 100 < w.minWithdrawPaise) return setError(L(`కనీసం ${rs(w.minWithdrawPaise)} విత్‌డ్రా చేయాలి`, `The smallest withdrawal is ${rs(w.minWithdrawPaise)}`));
    if (!upiId.trim()) return setError(L('UPI ID లేదా UPI ఫోన్ నంబర్ రాయండి', 'Enter your UPI ID or UPI phone number'));
    if (upiName.trim().length < 3) return setError(L('UPI ఖాతాలో ఉన్న పేరు రాయండి', 'Enter the name on the UPI account'));
    setBusy(true);
    try {
      await api('/journalist/wallet/withdraw', { method: 'POST', body: { amountRupees: n, upiId: upiId.trim(), upiName: upiName.trim() } });
      setForm(false); setAmount('');
      Alert.alert('✔', L('విత్‌డ్రా అభ్యర్థన ఆఫీస్‌కు వెళ్లింది. చెల్లించగానే నోటిఫికేషన్ వస్తుంది.', 'Withdrawal request sent to the office. You will get a notification when it is paid.'));
      refresh();
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} />} keyboardShouldPersistTaps="handled">
      {/* step 1: points */}
      <View style={[st.card, { backgroundColor: th.card, borderColor: th.border }]}>
        <T size={13} color={th.muted}>{L('నా పాయింట్లు', 'My points')}</T>
        <View style={st.row}>
          <T bold size={30}>{w.points}</T>
          <T bold size={18} color={GREEN} style={{ marginLeft: 10 }}>= {rs(w.pointsValuePaise)}</T>
        </View>
        <T size={12.5} color={th.muted}>{L(`ఇప్పటి రేటు: ${w.pointsPerRupee} పాయింట్లు = ₹1 (ఆఫీస్ మార్చవచ్చు)`, `Today's rate: ${w.pointsPerRupee} points = ₹1 (the office may change it)`)}</T>
        <Button title={L('పాయింట్లు వాలెట్‌కు మార్చండి', 'Move points to wallet')} icon="arrow-down-circle-outline" style={{ marginTop: 12 }}
          disabled={busy || w.pointsValuePaise < 1} loading={busy && !form} onPress={claim} />
      </View>

      {/* step 2: wallet */}
      <View style={[st.card, { backgroundColor: NAVY, borderColor: NAVY }]}>
        <View style={st.row}><Ionicons name="wallet" size={20} color="#FFD23F" /><T size={13} color="#C9D3E3" style={{ marginLeft: 6 }}>{L('వాలెట్ బ్యాలెన్స్', 'Wallet balance')}</T></View>
        <T bold size={32} color="#fff" style={{ marginTop: 2 }}>{rs(w.walletPaise)}</T>
        <T size={12} color="#C9D3E3">{L(`కనీస విత్‌డ్రా: ${rs(w.minWithdrawPaise)}`, `Smallest withdrawal: ${rs(w.minWithdrawPaise)}`)}</T>
        {w.pending ? (
          <View style={[st.pending]}>
            <T bold size={13.5} color="#fff">⏳ {L(`${rs(w.pending.amountPaise)} విత్‌డ్రా ఆఫీస్ చెల్లించాల్సి ఉంది`, `${rs(w.pending.amountPaise)} withdrawal waiting for the office`)}</T>
            <T size={12} color="#C9D3E3">UPI: {w.pending.upiId} · {when(w.pending.createdAt, te)}</T>
          </View>
        ) : !form ? (
          <Button title={L('డబ్బు విత్‌డ్రా చేయండి (UPI)', 'Withdraw money (UPI)')} icon="cash-outline" style={{ marginTop: 12 }}
            disabled={w.walletPaise < w.minWithdrawPaise} onPress={() => { setForm(true); setAmount(String(Math.floor(w.walletPaise / 100))); }} />
        ) : null}
        {!w.pending && w.walletPaise < w.minWithdrawPaise ? (
          <T size={12} color="#FFD23F" style={{ marginTop: 6 }}>{L(`${rs(w.minWithdrawPaise)} అయ్యాక విత్‌డ్రా చేయవచ్చు`, `You can withdraw once you have ${rs(w.minWithdrawPaise)}`)}</T>
        ) : null}
      </View>

      {/* step 3: withdraw form */}
      {form && !w.pending ? (
        <View style={[st.card, { backgroundColor: th.card, borderColor: NAVY }]}>
          <T bold size={16}>{L('UPI కి విత్‌డ్రా', 'Withdraw to UPI')}</T>
          <T bold style={st.label}>{L('మొత్తం (₹)', 'Amount (₹)')}</T>
          <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="100" placeholderTextColor={th.muted}
            style={[st.input, { color: th.text, borderColor: th.border }]} accessibilityLabel={L('మొత్తం', 'Amount')} />
          <T bold style={st.label}>{L('UPI ID లేదా UPI ఫోన్ నంబర్', 'UPI ID or UPI phone number')}</T>
          <TextInput value={upiId} onChangeText={setUpiId} autoCapitalize="none" autoCorrect={false} placeholder="name@okhdfc / 98xxxxxxxx" placeholderTextColor={th.muted}
            style={[st.input, { color: th.text, borderColor: th.border }]} accessibilityLabel="UPI ID" />
          <T bold style={st.label}>{L('UPI ఖాతాలో పేరు', 'Name on the UPI account')}</T>
          <TextInput value={upiName} onChangeText={setUpiName} placeholder={L('బ్యాంక్‌లో ఉన్న పేరు', 'Name as in the bank')} placeholderTextColor={th.muted}
            style={[st.input, { color: th.text, borderColor: th.border }]} accessibilityLabel={L('పేరు', 'Name')} />
          <T size={12} color={th.muted} style={{ marginTop: 8 }}>{L('ఆఫీస్ ఈ UPI కి డబ్బు పంపుతుంది. సరిగ్గా ఉందో చూసుకోండి.', 'The office sends the money to this UPI. Please check it is correct.')}</T>
          {error ? <T color={RED} style={{ marginTop: 8 }}>{error}</T> : null}
          <View style={[st.row, { marginTop: 12 }]}>
            <Button kind="outline" title={L('వద్దు', 'Cancel')} style={{ flex: 1, marginRight: 8 }} onPress={() => { setForm(false); setError(''); }} />
            <Button title={L('అభ్యర్థన పంపండి', 'Send request')} style={{ flex: 1.4 }} loading={busy} disabled={busy} onPress={withdraw} />
          </View>
        </View>
      ) : null}

      {/* withdrawals */}
      {w.withdrawals.length ? <T bold size={17} style={{ marginTop: 10, marginBottom: 6 }}>{L('నా విత్‌డ్రాలు', 'My withdrawals')}</T> : null}
      {w.withdrawals.map((x) => (
        <View key={x.id} style={[st.card, { backgroundColor: th.card, borderColor: th.border, padding: 12 }]}>
          <View style={st.row}>
            <T bold size={17} style={{ flex: 1 }}>{rs(x.amountPaise)}</T>
            <T size={12} color={th.muted}>{when(x.createdAt, te)}</T>
          </View>
          <T bold size={13} color={STATUS[x.status].color} style={{ marginTop: 2 }}>{te ? STATUS[x.status].te : STATUS[x.status].en}</T>
          <T size={12.5} color={th.muted}>UPI: {x.upiId}{x.utr ? ` · Ref: ${x.utr}` : ''}</T>
          {x.note ? <T size={12.5} color={RED}>{L('కారణం', 'Reason')}: {x.note}</T> : null}
        </View>
      ))}

      {/* history */}
      {w.history.length ? <T bold size={17} style={{ marginTop: 10, marginBottom: 6 }}>{L('వాలెట్ చరిత్ర', 'Wallet history')}</T> : null}
      {w.history.map((h) => (
        <View key={h.id} style={[st.row, { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: th.border }]}>
          <View style={{ flex: 1 }}>
            <T size={14}>{h.type === 'CLAIM' ? L(`⭐ ${h.points} పాయింట్లు వాలెట్‌కు`, `⭐ ${h.points} points moved in`) : h.type === 'WITHDRAW' ? L('💸 విత్‌డ్రా', '💸 Withdrawal') : L('↩ తిరిగి జమ', '↩ Returned')}</T>
            <T size={11.5} color={th.muted}>{when(h.createdAt, te)}</T>
          </View>
          <T bold size={15} color={h.amountPaise > 0 ? GREEN : RED}>{h.amountPaise > 0 ? '+' : '−'}{rs(Math.abs(h.amountPaise))}</T>
        </View>
      ))}
      {!w.history.length && !w.withdrawals.length ? (
        <T size={13} color={th.muted} style={{ marginTop: 10, textAlign: 'center' }}>
          {L('1. పాయింట్లు వాలెట్‌కు మార్చండి  2. వాలెట్ నుండి UPI కి విత్‌డ్రా చేయండి  3. ఆఫీస్ చెల్లిస్తుంది', '1. Move points to the wallet  2. Withdraw from the wallet to UPI  3. The office pays you')}
        </T>
      ) : null}
    </ScrollView>
  );
}

// ---------- office: withdrawal requests ----------
interface AdminWithdrawal extends Withdrawal { name: string | null; phone: string | null; level: string | null; approvedPosts: number }
export function AdminWithdrawalsScreen({ navigation }: any) {
  const th = useTheme();
  const { te, L } = useL();
  const [tab, setTab] = useState<'PENDING' | 'PAID' | 'REJECTED'>('PENDING');
  const q = useQuery({ queryKey: ['admin', 'withdrawals', tab], queryFn: () => api<{ items: AdminWithdrawal[]; pendingCount: number; pendingPaise: number }>(`/admin/wallet/withdrawals?status=${tab}`) });
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<'paid' | 'reject'>('paid');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const done = async (x: AdminWithdrawal) => {
    setError('');
    if (mode === 'paid' && text.trim().length < 6) return setError(L('UPI రిఫరెన్స్ (UTR) నంబర్ రాయండి', 'Enter the UPI reference (UTR) number'));
    if (mode === 'reject' && text.trim().length < 3) return setError(L('కారణం రాయండి', 'Write the reason'));
    setBusy(true);
    try {
      await api(`/admin/wallet/withdrawals/${x.id}/${mode === 'paid' ? 'paid' : 'reject'}`, { method: 'POST', body: mode === 'paid' ? { utr: text.trim() } : { reason: text.trim() } });
      setOpenId(null); setText('');
      qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} />}>
      <Button kind="outline" icon="settings-outline" title={L('పాయింట్ల నియమాలు / రేటు', 'Points rules & rate')} onPress={() => navigation.navigate('AdminPointRules')} />
      <View style={[st.row, { marginTop: 12, flexWrap: 'wrap' }]}>
        <Chip label={L('చెల్లించాల్సినవి', 'To pay')} active={tab === 'PENDING'} onPress={() => setTab('PENDING')} />
        <Chip label={L('చెల్లించినవి', 'Paid')} active={tab === 'PAID'} onPress={() => setTab('PAID')} />
        <Chip label={L('తిరస్కరించినవి', 'Rejected')} active={tab === 'REJECTED'} onPress={() => setTab('REJECTED')} />
      </View>
      {q.data && tab === 'PENDING' ? (
        <T bold size={14} style={{ marginTop: 10 }}>{L(`${q.data.pendingCount} అభ్యర్థనలు · మొత్తం ${rs(q.data.pendingPaise)}`, `${q.data.pendingCount} requests · total ${rs(q.data.pendingPaise)}`)}</T>
      ) : null}
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <ActivityIndicator color={th.green} style={{ margin: 30 }} />
        : !q.data.items.length ? <EmptyState icon="wallet-outline" title={L('ఏమీ లేవు', 'Nothing here')} />
        : q.data.items.map((x) => (
          <View key={x.id} style={[st.card, { backgroundColor: th.card, borderColor: x.status === 'PENDING' ? '#B45309' : th.border, marginTop: 10 }]}>
            <View style={st.row}>
              <T bold size={22} style={{ flex: 1 }}>{rs(x.amountPaise)}</T>
              <T size={12} color={th.muted}>{when(x.createdAt, te)}</T>
            </View>
            <T bold size={15}>{x.name ?? '—'}</T>
            <T size={12.5} color={th.muted}>{x.phone ?? ''} · {x.approvedPosts} {L('వార్తలు', 'stories')}</T>
            <View style={[st.upiBox, { backgroundColor: th.chip }]}>
              <View style={{ flex: 1 }}>
                <T bold size={15} selectable>{x.upiId}</T>
                <T size={12.5} color={th.muted}>{L('పేరు', 'Name')}: {x.upiName}</T>
              </View>
<T size={11} color={th.muted} style={{ marginLeft: 8, maxWidth: 70 }}>{L('నొక్కి పట్టుకుని కాపీ', 'Long-press to copy')}</T>
            </View>
            {x.status !== 'PENDING' ? (
              <T size={12.5} color={STATUS[x.status].color} style={{ marginTop: 6 }}>{te ? STATUS[x.status].te : STATUS[x.status].en}{x.utr ? ` · Ref ${x.utr}` : ''}{x.note ? ` · ${x.note}` : ''}</T>
            ) : openId === x.id ? (
              <View style={{ marginTop: 10 }}>
                <T bold size={13.5}>{mode === 'paid' ? L('మీ UPI యాప్‌తో చెల్లించాక, రిఫరెన్స్ (UTR) నంబర్ రాయండి', 'After paying from your UPI app, enter the reference (UTR) number') : L('తిరస్కరించడానికి కారణం (డబ్బు వాలెట్‌కు తిరిగి వెళ్తుంది)', 'Reason for rejecting (the money goes back to their wallet)')}</T>
                <TextInput value={text} onChangeText={setText} autoFocus placeholder={mode === 'paid' ? '412345678901' : L('ఉదా: UPI పేరు సరిపోలలేదు', 'e.g. UPI name does not match')} placeholderTextColor={th.muted}
                  style={[st.input, { color: th.text, borderColor: th.border }]} />
                {error ? <T color={RED} style={{ marginTop: 6 }}>{error}</T> : null}
                <View style={[st.row, { marginTop: 10 }]}>
                  <Button kind="outline" title={L('వద్దు', 'Cancel')} style={{ flex: 1, marginRight: 8 }} onPress={() => { setOpenId(null); setError(''); }} />
                  <Button title={mode === 'paid' ? L('✔ చెల్లించినట్లు గుర్తించు', '✔ Mark as paid') : L('తిరస్కరించు', 'Reject')} style={{ flex: 1.5 }} loading={busy} disabled={busy} onPress={() => done(x)} />
                </View>
              </View>
            ) : (
              <View style={[st.row, { marginTop: 10 }]}>
                <Button kind="outline" title={L('తిరస్కరించు', 'Reject')} style={{ flex: 1, marginRight: 8 }} onPress={() => { setOpenId(x.id); setMode('reject'); setText(''); setError(''); }} />
                <Button title={L('✔ చెల్లించాను', '✔ I have paid')} style={{ flex: 1.5 }} onPress={() => { setOpenId(x.id); setMode('paid'); setText(''); setError(''); }} />
              </View>
            )}
          </View>
        ))}
    </ScrollView>
  );
}

// ---------- office: points rules ----------
export function AdminPointRulesScreen({ navigation }: any) {
  const th = useTheme();
  const { L } = useL();
  const q = useQuery({ queryKey: ['admin', 'pointRules'], queryFn: () => api<{ perPost: Record<string, number>; multiplier: number; pointsPerRupee: number; minWithdrawRupees: number }>('/admin/wallet/rules') });
  const [v, setV] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (q.data && !v) setV({ JUNIOR: String(q.data.perPost.JUNIOR), JOURNALIST: String(q.data.perPost.JOURNALIST), SENIOR: String(q.data.perPost.SENIOR),
      multiplier: String(q.data.multiplier), pointsPerRupee: String(q.data.pointsPerRupee), minWithdrawRupees: String(q.data.minWithdrawRupees) });
  }, [q.data]);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!v) return <ActivityIndicator color={th.green} style={{ margin: 40 }} />;
  const num = (k: string) => parseInt(v[k], 10);
  const save = async () => {
    setError('');
    const body = { perPost: { JUNIOR: num('JUNIOR'), JOURNALIST: num('JOURNALIST'), SENIOR: num('SENIOR') }, multiplier: num('multiplier'), pointsPerRupee: num('pointsPerRupee'), minWithdrawRupees: num('minWithdrawRupees') };
    if ([body.perPost.JUNIOR, body.perPost.JOURNALIST, body.perPost.SENIOR, body.multiplier, body.pointsPerRupee, body.minWithdrawRupees].some((n) => !Number.isFinite(n) || n < 0))
      return setError(L('అన్నిచోట్లా సంఖ్యలు మాత్రమే రాయండి', 'Enter numbers only'));
    setBusy(true);
    try { await api('/admin/wallet/rules', { method: 'PUT', body }); q.refetch(); Alert.alert('✔', L('నియమాలు సేవ్ అయ్యాయి. ఇక నుండి ఆమోదించే వార్తలకు వర్తిస్తాయి.', 'Saved. They apply to stories approved from now on.'), [{ text: 'OK', onPress: () => navigation.goBack() }]); }
    catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  const field = (k: string, label: string, hint?: string) => (
    <View style={{ marginTop: 12 }}>
      <T bold size={14}>{label}</T>
      {hint ? <T size={12} color={th.muted}>{hint}</T> : null}
      <TextInput value={v[k]} onChangeText={(t) => setV({ ...v, [k]: t.replace(/[^0-9]/g, '') })} keyboardType="number-pad"
        style={[st.input, { color: th.text, borderColor: th.border, width: 140 }]} accessibilityLabel={label} />
    </View>
  );
  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <View style={[st.card, { backgroundColor: th.card, borderColor: th.border }]}>
        <T bold size={16}>{L('ఒక్కో ఆమోదించిన వార్తకు పాయింట్లు', 'Points for each approved story')}</T>
        {field('JUNIOR', L('జూనియర్ జర్నలిస్ట్', 'Junior Journalist'))}
        {field('JOURNALIST', L('జర్నలిస్ట్', 'Journalist'))}
        {field('SENIOR', L('సీనియర్ జర్నలిస్ట్', 'Senior Journalist'))}
      </View>
      <View style={[st.card, { backgroundColor: th.card, borderColor: th.border }]}>
        <T bold size={16}>{L('ఆఫర్: రెట్టింపు పాయింట్లు', 'Offer: double points')}</T>
        <T size={12} color={th.muted}>{L('1 = సాధారణం, 2 = రెట్టింపు, 3 = మూడు రెట్లు. ఆఫర్ ముగిశాక 1 కి మార్చండి.', '1 = normal, 2 = double, 3 = triple. Set back to 1 when the offer ends.')}</T>
        <View style={[st.row, { marginTop: 8 }]}>
          {['1', '2', '3'].map((m) => <Chip key={m} label={m === '1' ? L('సాధారణం', 'Normal') : `${m}×`} active={v.multiplier === m} onPress={() => setV({ ...v, multiplier: m })} />)}
        </View>
      </View>
      <View style={[st.card, { backgroundColor: th.card, borderColor: th.border }]}>
        <T bold size={16}>{L('డబ్బు', 'Money')}</T>
        {field('pointsPerRupee', L('ఎన్ని పాయింట్లు = ₹1', 'How many points = ₹1'), L('ఉదా: 2 అంటే 2 పాయింట్లు = ₹1', 'e.g. 2 means 2 points = ₹1'))}
        {field('minWithdrawRupees', L('కనీస విత్‌డ్రా (₹)', 'Smallest withdrawal (₹)'))}
        <T size={12} color={th.muted} style={{ marginTop: 8 }}>{L('రేటు మార్చితే, ఇంకా వాలెట్‌కు మార్చని పాయింట్లకు కొత్త రేటు వర్తిస్తుంది. వాలెట్‌లో ఉన్న డబ్బు మారదు.', 'A new rate applies to points not yet moved to the wallet. Money already in wallets does not change.')}</T>
      </View>
      {error ? <T color={RED} style={{ marginTop: 6 }}>{error}</T> : null}
      <Button title={L('సేవ్ చేయండి', 'Save')} icon="checkmark" style={{ marginTop: 14 }} loading={busy} disabled={busy} onPress={save} />
    </ScrollView>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  card: { borderWidth: 1, borderRadius: 14, padding: 16, marginBottom: 12 },
  label: { marginTop: 12, marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, marginTop: 4 },
  pending: { marginTop: 12, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 10, padding: 10 },
  upiBox: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, padding: 10, marginTop: 8 },
  copy: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, marginLeft: 8 },
});
