import React, { useLayoutEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { T } from '../components/ui';
import { LevelBadge } from '../components/LevelBadge';
import { LEVEL, RED, NAVY } from '../share/NewsPoster';
import { useSettings } from '../store/settings';
import { useArticles, useLocations } from '../api/hooks';
import { FeedList } from '../components/FeedList';
import { useTheme } from '../theme';
import { useName, useT } from '../i18n';
import { DropField, PickSheet } from './PlacesScreen';

/** News for one place, topic or breaking alerts. For a district, a "Mandal / town" dropdown narrows it down. */
export function ListFeedScreen({ route, navigation }: any) {
  const { title, filter, districtId } = route.params as { title: string; filter: any; districtId?: string };
  const th = useTheme();
  const name = useName();
  const q = useArticles(filter);
  const children = useLocations(districtId);
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);

  const t = useT();
  const [sheet, setSheet] = useState(false);
  const mandals = useMemo(() => (children.data ?? []).filter((c) => c.type === 'MANDAL' || c.type === 'MUNICIPALITY')
    .sort((a, b) => a.nameEn.localeCompare(b.nameEn)), [children.data]);
  const reporterHead = filter?.authorId ? <ReporterHead id={filter.authorId} /> : null;
  const header = districtId && mandals.length ? <DropField label={t.plMandal} value={t.plAllMandals} onPress={() => setSheet(true)} /> : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      {reporterHead}
      {header ? <View style={{ paddingHorizontal: 12, paddingTop: 10 }}>{header}</View> : null}
      <FeedList query={q} mode="immersive" />
      <PickSheet visible={sheet} title={t.plMandal} items={mandals} selectedId="" search allLabel={t.plAllMandals}
        onPick={(p) => { setSheet(false); if (p) navigation.push('ListFeed', { title: name(p), filter: { locationId: p.id } }); }} onClose={() => setSheet(false)} />
    </View>
  );
}

/** Top of a reporter's page: photo, name + tick, designation and how many stories they have posted. */
function ReporterHead({ id }: { id: string }) {
  const th = useTheme();
  const te = useSettings((s) => s.language) === 'te';
  const q = useQuery({ queryKey: ['reporter', id], queryFn: () => api<{ name: string; photoUrl: string | null; level: string | null; stories: number }>(`/reporters/${id}`) });
  const r = q.data;
  if (!r) return null;
  const lvl = r.level ? LEVEL[r.level] : null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, backgroundColor: th.card, borderBottomWidth: 1, borderColor: th.border }}>
      {r.photoUrl
        ? <Image source={{ uri: r.photoUrl }} style={{ width: 54, height: 54, borderRadius: 27, borderWidth: 2, borderColor: RED, marginRight: 12 }} contentFit="cover" />
        : <View style={{ width: 54, height: 54, borderRadius: 27, borderWidth: 2, borderColor: RED, marginRight: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: th.chip }}><Ionicons name="person" size={24} color={th.text} /></View>}
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <T bold size={17} numberOfLines={1} style={{ flexShrink: 1 }}>{r.name}</T>
          <LevelBadge level={r.level} size={16} />
        </View>
        {lvl ? <View style={{ alignSelf: 'flex-start', backgroundColor: '#DCE8F8', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1, marginTop: 3 }}><T bold size={11} color={NAVY}>{te ? lvl.te : lvl.en}</T></View> : null}
        <T size={12.5} color={th.muted} style={{ marginTop: 3 }}>📰 {te ? `${r.stories} వార్తలు పోస్ట్ చేశారు` : `${r.stories} stories posted`}</T>
      </View>
    </View>
  );
}
