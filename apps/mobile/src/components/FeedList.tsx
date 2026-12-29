import React, { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, LayoutChangeEvent, RefreshControl, View } from 'react-native';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { useNavigation } from '@react-navigation/native';
import type { Page, ArticleCard } from '../api/types';
import { NewsCard } from './NewsCard';
import { StoryPage } from './StoryPage';
import { FlipDeck } from './FlipDeck';
import { AdCard, isAd, useAds, withAds } from './AdCard';
import { Button, EmptyState, ErrorState, FeedSkeleton, T } from './ui';
import { Ionicons } from '@expo/vector-icons';
import { useSettings } from '../store/settings';
import { useTheme } from '../theme';
import { useT } from '../i18n';
import type { FeedMode } from '../store/settings';

/**
 * Infinite, pull-to-refresh news list used by every feed.
 * Loads one page at a time as the reader scrolls. Handles loading, error and empty states.
 * In "immersive" mode each story fills the screen and you flip through stories like pages (FlipDeck).
 */
export function FeedList({ query, mode = 'compact', header, empty, onPageChange, onTapStory, topSpace = 0 }: {
  query: UseInfiniteQueryResult<InfiniteData<Page>>;
  mode?: FeedMode;
  header?: React.ReactElement;
  empty?: React.ReactElement;
  onPageChange?: (index: number) => void;
  onTapStory?: () => void;
  /** height of a bar drawn over the top of the stories (Home header); stories without a photo start below it */
  topSpace?: number;
}) {
  const nav = useNavigation<any>();
  const th = useTheme();
  const t = useT();
  const [height, setHeight] = useState(0);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  // one ad after every 5 stories (when the admin has running ads for this reader's places)
  const ads = useAds();
  const pages = query.data?.pages;
  const caughtUp = !!pages?.length && !!pages[pages.length - 1].caughtUp && !query.hasNextPage;
  // after the last of today's stories: a closing page "you have seen all of today's news"
  const mixed = useMemo(() => {
    const m: any[] = withAds(items, ads.data);
    return caughtUp && items.length ? [...m, END] : m;
  }, [items, ads.data, caughtUp]);
  const total = query.data?.pages[0]?.total;
  const open = (a: ArticleCard) => nav.navigate('Article', { slug: a.slug });
  const immersive = mode === 'immersive';

  const list = immersive ? (
    items.length ? (
      <FlipDeck
        items={mixed}
        height={height}
        keyOf={(a: any) => (a === END ? 'end' : isAd(a) ? a.key : a.id)}
        renderPage={(a: any, i, live) => a === END
          ? <CaughtUp height={height} topSpace={topSpace} onAgain={() => { query.refetch(); }} />
          : isAd(a)
          ? <View style={{ paddingTop: topSpace }}><AdCard ad={a.ad} height={height - topSpace} live={live} /></View>
          : <StoryPage a={a} height={height} index={i} total={total ?? items.length} onTap={live ? onTapStory : undefined} topSpace={topSpace} />}
        onIndexChange={onPageChange}
        onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && query.fetchNextPage()}
        onRefresh={() => { query.refetch(); }}
        refreshing={query.isRefetching && !query.isFetchingNextPage}
        loadingMore={query.isFetchingNextPage}
      />
    ) : (
      empty ?? <EmptyState icon="newspaper-outline" title={t.emptyFeed} hint={t.emptyFeedHint} />
    )
  ) : (
    <FlatList
      data={mixed}
      keyExtractor={(a: any) => (a === END ? 'end' : isAd(a) ? a.key : a.id)}
      renderItem={({ item }: { item: any }) => (item === END ? <CaughtUp onAgain={() => { query.refetch(); }} /> : isAd(item) ? <AdCard ad={item.ad} /> : <NewsCard a={item} onPress={() => open(item)} />)}
      ListHeaderComponent={header}
      ListEmptyComponent={empty ?? <EmptyState icon="newspaper-outline" title={t.emptyFeed} hint={t.emptyFeedHint} />}
      ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator style={{ margin: 20 }} color={th.green} /> : <View style={{ height: 24 }} />}
      onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && query.fetchNextPage()}
      onEndReachedThreshold={0.6}
      refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => { query.refetch(); }} tintColor={th.green} colors={[th.green]} />}
      contentContainerStyle={{ paddingTop: 12 }}
      initialNumToRender={4}
      windowSize={7}
      removeClippedSubviews
    />
  );

  // One wrapper that is always mounted, so the screen height is known before the first story is shown.
  return (
    <View style={{ flex: 1 }} onLayout={(e: LayoutChangeEvent) => setHeight(Math.round(e.nativeEvent.layout.height))}>
      {query.isPending || (immersive && height === 0) ? (
        <>{immersive ? null : header}<FeedSkeleton /></>
      ) : query.isError && !items.length ? (
        <>{header}<ErrorState error={query.error} onRetry={() => query.refetch()} /></>
      ) : (
        list
      )}
    </View>
  );
}


const END = { __end: true } as const;

/** Closing page after the last of today's news. "Show again" loads the same news in a new order. */
function CaughtUp({ height, topSpace = 0, onAgain }: { height?: number; topSpace?: number; onAgain: () => void }) {
  const th = useTheme();
  const te = useSettings((s) => s.language) === 'te';
  return (
    <View style={{ height, alignItems: 'center', justifyContent: 'center', padding: 30, paddingTop: 30 + topSpace, backgroundColor: th.card }}>
      <Ionicons name="checkmark-done-circle" size={64} color={th.green} />
      <T bold size={20} style={{ marginTop: 12, textAlign: 'center' }}>{te ? 'ఈ రోజు వార్తలన్నీ చూశారు' : "You have seen all of today's news"}</T>
      <T size={14} color={th.muted} style={{ marginTop: 6, textAlign: 'center' }}>
        {te ? 'గత 24 గంటల్లో వచ్చిన ఆంధ్రప్రదేశ్, తెలంగాణ వార్తలు అన్నీ పూర్తయ్యాయి. కొత్త వార్తలు రాగానే ఇక్కడ కనిపిస్తాయి.' : 'All Andhra Pradesh and Telangana news from the last 24 hours is done. New stories will appear here as they come.'}
      </T>
      <Button title={te ? 'మళ్లీ మొదటి నుండి చూడండి' : 'Start again'} icon="refresh" style={{ marginTop: 18 }} onPress={onAgain} />
    </View>
  );
}
