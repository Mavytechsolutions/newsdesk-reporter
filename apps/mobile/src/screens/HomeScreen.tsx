import React, { useEffect, useRef, useState } from 'react';
import { Animated, FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useCategories, useFeed } from '../api/hooks';
import { FeedList } from '../components/FeedList';
import { EmptyState, IconBtn, T } from '../components/ui';
import { useFont, useTheme } from '../theme';
import { useName, useT } from '../i18n';
import { useSettings } from '../store/settings';

/**
 * Home. In the full-screen story view the top bar and the bottom tabs float over the story:
 * they show when the app opens, hide after the first swipe, and come back when you tap a story.
 */
export function HomeScreen({ navigation }: any) {
  const th = useTheme();
  const t = useT();
  const name = useName();
  const font = useFont();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const [tab, setTab] = useState('for-you');
  const cats = useCategories();
  const feed = useFeed(tab);
  const { places } = useSettings();
  // Always one story per screen (like a flip-book) — the list/full-screen switch was removed to keep the app simple.
  const feedMode = 'immersive' as const;
  const immersive = true;
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [headerH, setHeaderH] = useState(120);
  const anim = useRef(new Animated.Value(1)).current;
  const placeLabel = places.length ? (places.length === 1 ? name(places[0]) : `${name(places[0])} +${places.length - 1}`) : t.allPlaces;
  const needsLocation = feed.data?.pages[0]?.needsLocation;
  const showChrome = !immersive || chrome;

  useEffect(() => {
    Animated.timing(anim, { toValue: showChrome ? 1 : 0, duration: 220, useNativeDriver: true }).start();
  }, [showChrome, anim]);

  // Bottom tabs float over the story in full-screen view, so hiding them never changes the story size.
  useEffect(() => {
    if (!focused) return;
    const base = { backgroundColor: th.card, borderTopColor: th.border };
    navigation.setOptions({
      tabBarStyle: immersive ? { ...base, position: 'absolute', display: showChrome ? 'flex' : 'none' } : base,
      tabBarLabelStyle: { fontFamily: font(), fontSize: 11 },
    });
  }, [navigation, immersive, showChrome, focused, th, font]);

  const header = (
    <View onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)} style={[styles.header, { paddingTop: insets.top + 6, backgroundColor: th.header }]}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <T bold size={20} color="#fff" style={{ letterSpacing: 1 }}>MAVY <T bold size={20} color={th.green}>NEWS</T></T>
          <Pressable onPress={() => navigation.navigate('Places')} style={styles.row} accessibilityRole="button" accessibilityLabel={t.myPlaces}>
            <Ionicons name="location" size={13} color={th.green} />
            <T size={12} color="rgba(255,255,255,0.85)" numberOfLines={1} style={{ marginLeft: 3, maxWidth: 200 }}>{placeLabel}</T>
            <Ionicons name="chevron-down" size={13} color="rgba(255,255,255,0.85)" />
          </Pressable>
        </View>
        <IconBtn label={t.explore} name="search" color="#fff" onPress={() => navigation.navigate('Explore')} />
        <IconBtn label={t.profile} name="person-circle-outline" color="#fff" size={26} onPress={() => navigation.navigate('Profile')} />
      </View>
      <Pressable onPress={() => setSectionsOpen(true)} accessibilityRole="button" accessibilityLabel={t.sections}
        style={({ pressed }) => [styles.sectionsBtn, { opacity: pressed ? 0.8 : 1 }]}>
        <Ionicons name="grid-outline" size={16} color="#fff" />
        <T bold size={15} color="#fff" style={{ marginLeft: 8, flex: 1 }} numberOfLines={1}>
          {(() => { const c = (cats.data ?? []).find((x) => x.slug === tab); return c ? name(c) : t.sections; })()}
        </T>
        <Ionicons name="chevron-down" size={18} color="#fff" />
      </Pressable>
    </View>
  );

  const body = needsLocation ? (
    <View style={{ flex: 1, paddingTop: immersive ? headerH : 0 }}>
      <EmptyState icon="location-outline" title={t.needsLocation} action={{ title: t.choosePlacesBtn, onPress: () => navigation.navigate('Places') }} />
    </View>
  ) : (
    <FeedList
      key={`${tab}-${feedMode}`}
      query={feed}
      mode={feedMode}
      onTapStory={() => setChrome((c) => !c)}
      onPageChange={() => setChrome(false)}
      topSpace={Math.max(0, headerH - insets.top)}
    />
  );

  if (!immersive)
    return (
      <View style={{ flex: 1, backgroundColor: th.bg }}>
        {header}
        {body}
      </View>
    );

  const sheet = (
    <Modal visible={sectionsOpen} transparent animationType="slide" onRequestClose={() => setSectionsOpen(false)}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' }} onPress={() => setSectionsOpen(false)} accessibilityLabel="Close" />
      <View style={[styles.sheet, { backgroundColor: th.card, paddingBottom: insets.bottom + 8 }]}>
        <View style={[styles.row, { paddingHorizontal: 18, paddingVertical: 14 }]}>
          <T bold size={18} style={{ flex: 1 }}>{t.sections}</T>
          <Pressable onPress={() => setSectionsOpen(false)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={24} color={th.muted} /></Pressable>
        </View>
        <FlatList
          data={cats.data ?? []}
          keyExtractor={(c) => c.slug}
          numColumns={2}
          style={{ maxHeight: 520 }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8 }}
          renderItem={({ item: c }) => {
            const on = c.slug === tab;
            return (
              <Pressable onPress={() => { setTab(c.slug); setSectionsOpen(false); }} accessibilityRole="button" accessibilityState={{ selected: on }}
                style={[styles.sectionCell, { borderColor: on ? th.green : th.border, backgroundColor: on ? th.green : th.bg }]}>
                {c.slug === 'breaking' ? <View style={[styles.liveDot, { backgroundColor: on ? '#fff' : th.red }]} /> : null}
                <T bold={on} size={15} color={on ? '#fff' : th.text} numberOfLines={1}>{name(c)}</T>
              </Pressable>
            );
          }}
        />
      </View>
    </Modal>
  );
  return (
    <View style={{ flex: 1, backgroundColor: '#000', paddingTop: insets.top, paddingBottom: insets.bottom }}>
      {sheet}
      {body}
      <Animated.View
        pointerEvents={showChrome ? 'auto' : 'none'}
        style={[styles.overlay, { opacity: anim, transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-headerH, 0] }) }] }]}
      >
        {header}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 12 },
  overlay: { position: 'absolute', left: 0, right: 0, top: 0, elevation: 20, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
  sectionsBtn: { flexDirection: 'row', alignItems: 'center', marginTop: 10, marginBottom: 12, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.12)' },
  sheet: { borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  sectionCell: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', margin: 5, paddingVertical: 13, borderRadius: 10, borderWidth: 1 },
  tabPill: {
    flexDirection: 'row', alignItems: 'center', marginRight: 8, paddingHorizontal: 14, paddingVertical: 5,
    borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
});
