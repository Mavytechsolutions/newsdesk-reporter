import React, { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocations } from '../api/hooks';
import { api, useAuth } from '../api/client';
import type { Place } from '../api/types';
import { Button, ErrorState, T } from '../components/ui';
import { useTheme } from '../theme';
import { useName, useT } from '../i18n';
import { useSettings } from '../store/settings';
import { useQueryClient } from '@tanstack/react-query';

/** Pick a place with three simple dropdowns: State → District → Mandal (or "All mandals").
 *  More than one place can be added with "+ Add another place". Used in first-time setup and from Profile. */
export function PlacePicker({ onDone, doneLabel, onSkip }: { onDone: (p: Place[]) => void; doneLabel: string; onSkip?: () => void }) {
  const th = useTheme();
  const t = useT();
  const name = useName();
  const insets = useSafeAreaInsets();
  const states = useLocations();
  const [stateId, setStateId] = useState<string | null>(null);
  const st = states.data?.find((x) => x.id === stateId) ?? states.data?.find((x) => x.nameEn === 'Andhra Pradesh') ?? states.data?.[0];
  const districts = useLocations(st?.id);
  const HOME = ['Anantapur', 'Sri Sathya Sai'];
  const districtList = useMemo(() => [...(districts.data ?? [])].sort((a, b) => {
    const ia = HOME.indexOf(a.nameEn), ib = HOME.indexOf(b.nameEn);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.nameEn.localeCompare(b.nameEn);
  }), [districts.data]);
  const [district, setDistrict] = useState<Place | null>(null);
  const children = useLocations(district?.id);
  const mandals = useMemo(() => (children.data ?? []).filter((c) => c.type === 'MANDAL' || c.type === 'MUNICIPALITY')
    .sort((a, b) => a.nameEn.localeCompare(b.nameEn)), [children.data]);
  const [mandal, setMandal] = useState<Place | null>(null); // null = all mandals of the district
  const [allDistricts, setAllDistricts] = useState(false); // the whole state
  const [saved, setSaved] = useState<Place[]>(useSettings.getState().places);
  const [sheet, setSheet] = useState<null | 'state' | 'district' | 'mandal'>(null);
  const [err, setErr] = useState('');

  const current = mandal ?? district ?? (allDistricts && st ? st : null);
  const addCurrent = (list: Place[]) => (current && !list.some((p) => p.id === current.id) ? [...list, current].slice(0, 10) : list);
  const resetPick = () => { setDistrict(null); setMandal(null); setAllDistricts(false); };

  if (states.isError || districts.isError)
    return (
      <View style={{ flex: 1, backgroundColor: th.bg, paddingTop: insets.top }}>
        <ErrorState error={states.error ?? districts.error} onRetry={() => { states.refetch(); districts.refetch(); }} />
      </View>
    );

  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 160 }} keyboardShouldPersistTaps="handled">
        <T bold size={24}>{t.choosePlaces}</T>
        <T color={th.muted} style={{ marginTop: 6, marginBottom: 22 }}>{t.choosePlacesHint}</T>

        {saved.length > 0 && (
          <View style={{ marginBottom: 18 }}>
            <T bold size={13} color={th.muted} style={{ marginBottom: 8 }}>{t.plYours}</T>
            <View style={styles.wrap}>
              {saved.map((p) => (
                <Pressable key={p.id} onPress={() => setSaved((cur) => cur.filter((x) => x.id !== p.id))} accessibilityRole="button" accessibilityLabel={`${name(p)} ✕`}
                  style={[styles.chip, { backgroundColor: th.card, borderColor: th.green }]}>
                  <Ionicons name="location" size={14} color={th.green} />
                  <T size={14} style={{ marginHorizontal: 5 }}>{name(p)}</T>
                  <Ionicons name="close" size={16} color={th.muted} />
                </Pressable>
              ))}
            </View>
          </View>
        )}

        <DropField label={t.plState} value={st ? name(st) : null} onPress={() => setSheet('state')} />
        <DropField label={t.plDistrict} value={district ? name(district) : allDistricts ? t.plAllDistricts : null} onPress={() => setSheet('district')} />
        {!allDistricts && (
          <DropField label={t.plMandal} value={district ? (mandal ? name(mandal) : t.plAllMandals) : null} onPress={() => setSheet('mandal')}
            disabled={!district} onDisabledPress={() => setErr(t.plNeedDistrict)} />
        )}
        {err ? <T color={th.red} size={14} style={{ marginBottom: 10 }}>{err}</T> : null}

        {current && (
          <Pressable onPress={() => { setSaved((cur) => addCurrent(cur)); resetPick(); setErr(''); }} accessibilityRole="button" style={[styles.row, { paddingVertical: 8 }]}>
            <Ionicons name="add-circle-outline" size={22} color={th.green} />
            <T bold color={th.green} style={{ marginLeft: 6 }}>{t.plAddAnother}</T>
          </Pressable>
        )}
      </ScrollView>

      <View style={[styles.bar, { backgroundColor: th.card, borderColor: th.border, paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.row}>
          {onSkip && <Button kind="outline" title={t.skip} onPress={onSkip} style={{ flex: 1, marginRight: 8 }} />}
          <Button title={doneLabel} style={{ flex: 1 }} onPress={() => {
            const final = addCurrent(saved);
            if (!final.length && !onSkip) { setErr(t.plNeedDistrict); return; }
            onDone(final);
          }} />
        </View>
      </View>

      <PickSheet
        visible={sheet === 'state'} title={t.plState} items={states.data ?? []} selectedId={st?.id}
        onPick={(p) => { if (p && p.id !== st?.id) { setStateId(p.id); resetPick(); } setSheet(null); }} onClose={() => setSheet(null)} />
      <PickSheet
        visible={sheet === 'district'} title={t.plDistrict} items={districtList} selectedId={district?.id ?? (allDistricts ? '' : '-')} loading={!districts.data} search
        allLabel={t.plAllDistricts}
        onPick={(p) => { if (!p) { setDistrict(null); setMandal(null); setAllDistricts(true); } else if (p.id !== district?.id) { setDistrict(p); setMandal(null); setAllDistricts(false); } setSheet(null); setErr(''); }}
        onClose={() => setSheet(null)} />
      <PickSheet
        visible={sheet === 'mandal'} title={t.plMandal} items={mandals} selectedId={mandal?.id ?? ''} loading={!!district && !children.data} search
        allLabel={t.plAllMandals} emptyText={t.mandalsSoon}
        onPick={(p) => { setMandal(p); setSheet(null); }} onClose={() => setSheet(null)} />
    </View>
  );
}

// ---------- shared: place picker — three dropdowns: State → District (or all) → Mandal (or all) ----------
export type PlaceValue = { state?: Place; district?: Place; mandal?: Place };
/** The place the story / request is for: the mandal, else the district, else the whole state ("All districts"). */
export const placeOf = (v: PlaceValue) => v.mandal ?? v.district ?? v.state;
export function PlaceSelect({ value, onChange, allowAllDistricts = true }: { value: PlaceValue; onChange: (v: PlaceValue) => void; allowAllDistricts?: boolean }) {
  const t = useT();
  const name = useName();
  const states = useLocations();
  const [stateId, setStateId] = useState<string | null>(null);
  const st = states.data?.find((s) => s.id === (value.state?.id ?? stateId)) ?? states.data?.find((s) => s.nameEn === 'Andhra Pradesh') ?? states.data?.[0];
  const districts = useLocations(st?.id);
  const children = useLocations(value.district?.id);
  const HOME = ['Anantapur', 'Sri Sathya Sai'];
  const list = useMemo(() => [...(districts.data ?? [])].sort((a, b) => {
    const ia = HOME.indexOf(a.nameEn), ib = HOME.indexOf(b.nameEn);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.nameEn.localeCompare(b.nameEn);
  }), [districts.data]);
  const mandals = useMemo(() => (children.data ?? []).filter((c) => c.type === 'MANDAL' || c.type === 'MUNICIPALITY')
    .sort((a, b) => a.nameEn.localeCompare(b.nameEn)), [children.data]);
  const [sheet, setSheet] = useState<null | 'state' | 'district' | 'mandal'>(null);
  const [hint, setHint] = useState('');
  const th = useTheme();
  const allDistricts = !!value.state && !value.district;
  return (
    <View>
      <DropField label={t.plState} value={st ? name(st) : null} onPress={() => setSheet('state')} />
      <DropField label={t.plDistrict} value={value.district ? name(value.district) : allDistricts ? t.plAllDistricts : null} onPress={() => setSheet('district')} />
      {!allDistricts && (
        <DropField label={t.plMandal} value={value.district ? (value.mandal ? name(value.mandal) : t.plAllMandals) : null}
          onPress={() => setSheet('mandal')} disabled={!value.district} onDisabledPress={() => setHint(t.plNeedDistrict)} />
      )}
      {hint && !value.district && !allDistricts ? <T color={th.red} size={14}>{hint}</T> : null}

      <PickSheet visible={sheet === 'state'} title={t.plState} items={states.data ?? []} selectedId={st?.id}
        onPick={(p) => { if (p && p.id !== st?.id) { setStateId(p.id); onChange({}); } setSheet(null); }} onClose={() => setSheet(null)} />
      <PickSheet visible={sheet === 'district'} title={t.plDistrict} items={list} selectedId={value.district?.id ?? (allDistricts ? '' : '-')}
        loading={!districts.data} search allLabel={allowAllDistricts ? t.plAllDistricts : undefined}
        onPick={(p) => { onChange(p ? { state: st, district: p } : { state: st }); setSheet(null); setHint(''); }} onClose={() => setSheet(null)} />
      <PickSheet visible={sheet === 'mandal'} title={t.plMandal} items={mandals} selectedId={value.mandal?.id ?? ''}
        loading={!!value.district && !children.data} search allLabel={t.plAllMandals} emptyText={t.mandalsSoon}
        onPick={(p) => { onChange({ state: st, district: value.district, mandal: p ?? undefined }); setSheet(null); }} onClose={() => setSheet(null)} />
    </View>
  );
}

/** A box that looks like a dropdown: label above, chosen value (or "Choose") inside, arrow on the right. */
export function DropField({ label, value, onPress, disabled, onDisabledPress }: {
  label: string; value: string | null; onPress: () => void; disabled?: boolean; onDisabledPress?: () => void;
}) {
  const th = useTheme();
  const t = useT();
  return (
    <View style={{ marginBottom: 14, opacity: disabled ? 0.45 : 1 }}>
      <T bold size={13} color={th.muted} style={{ marginBottom: 6 }}>{label}</T>
      <Pressable onPress={disabled ? onDisabledPress : onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${value ?? t.plChoose}`}
        style={({ pressed }) => [styles.field, { backgroundColor: th.card, borderColor: value ? th.green : th.border, opacity: pressed ? 0.8 : 1 }]}>
        <T size={17} bold={!!value} color={value ? th.text : th.muted} style={{ flex: 1 }} numberOfLines={1}>{value ?? t.plChoose}</T>
        <Ionicons name="chevron-down" size={22} color={th.muted} />
      </Pressable>
    </View>
  );
}

/** Bottom sheet with a plain list (and a search box for long lists). `allLabel` adds a first row that picks null. */
export function PickSheet({ visible, title, items, selectedId, onPick, onClose, loading, search, allLabel, emptyText }: {
  visible: boolean; title: string; items: Place[]; selectedId?: string; onPick: (p: Place | null) => void; onClose: () => void;
  loading?: boolean; search?: boolean; allLabel?: string; emptyText?: string;
}) {
  const th = useTheme();
  const t = useT();
  const name = useName();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? items.filter((p) => p.nameEn.toLowerCase().includes(k) || p.nameTe.includes(q.trim())) : items;
  }, [items, q]);
  const row = (label: string, on: boolean, onPress: () => void, key: string) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={({ pressed }) => [styles.sheetRow, { borderColor: th.border, backgroundColor: pressed ? th.bg : 'transparent' }]}>
      <T size={17} bold={on} color={on ? th.green : th.text} style={{ flex: 1 }}>{label}</T>
      {on ? <Ionicons name="checkmark" size={22} color={th.green} /> : null}
    </Pressable>
  );
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} onShow={() => setQ('')}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { backgroundColor: th.card, paddingBottom: insets.bottom + 8 }]}>
        <View style={[styles.row, { paddingHorizontal: 18, paddingVertical: 14 }]}>
          <T bold size={18} style={{ flex: 1 }}>{title}</T>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={24} color={th.muted} /></Pressable>
        </View>
        {search && items.length > 8 ? (
          <View style={[styles.search, { backgroundColor: th.bg, borderColor: th.border }]}>
            <Ionicons name="search" size={18} color={th.muted} />
            <TextInput value={q} onChangeText={setQ} placeholder={t.plSearch} placeholderTextColor={th.muted}
              style={{ flex: 1, marginLeft: 8, fontSize: 16, color: th.text, paddingVertical: 8 }} />
          </View>
        ) : null}
        {loading ? <ActivityIndicator color={th.green} style={{ margin: 30 }} /> : (
          <FlatList
            data={shown}
            keyExtractor={(p) => p.id}
            keyboardShouldPersistTaps="handled"
            style={{ maxHeight: 460 }}
            ListHeaderComponent={allLabel && !q ? row(allLabel, !selectedId, () => onPick(null), 'all') : undefined}
            ListEmptyComponent={<T color={th.muted} size={14} style={{ padding: 18 }}>{q ? '—' : emptyText ?? ''}</T>}
            renderItem={({ item }) => row(name(item), item.id === selectedId, () => onPick(item), item.id)}
          />
        )}
      </View>
    </Modal>
  );
}

/** Route used from Home header / Profile. Saves on the phone and, when logged in, to the account. */
export function PlacesScreen({ navigation }: any) {
  const t = useT();
  const qc = useQueryClient();
  return (
    <PlacePicker
      doneLabel={t.done}
      onDone={async (places) => {
        useSettings.getState().setPlaces(places);
        if (useAuth.getState().loggedIn)
          await api('/me/locations', { method: 'PUT', body: { locationIds: places.map((p) => p.id) } }).catch(() => undefined);
        qc.invalidateQueries({ queryKey: ['feed'] });
        navigation.goBack();
      }}
    />
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14 },
  chip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, marginRight: 8, marginBottom: 8 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 15, borderTopWidth: StyleSheet.hairlineWidth },
  search: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 12, borderTopWidth: 1 },
});
