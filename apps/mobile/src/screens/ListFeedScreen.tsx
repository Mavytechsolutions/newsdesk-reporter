import React, { useLayoutEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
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
  const header = districtId && mandals.length ? <DropField label={t.plMandal} value={t.plAllMandals} onPress={() => setSheet(true)} /> : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      {header ? <View style={{ paddingHorizontal: 12, paddingTop: 10 }}>{header}</View> : null}
      <FeedList query={q} mode="immersive" />
      <PickSheet visible={sheet} title={t.plMandal} items={mandals} selectedId="" search allLabel={t.plAllMandals}
        onPick={(p) => { setSheet(false); if (p) navigation.push('ListFeed', { title: name(p), filter: { locationId: p.id } }); }} onClose={() => setSheet(false)} />
    </View>
  );
}
