import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import * as Haptics from 'expo-haptics';
import { api, qs, useAuth } from './client';
import type { ArticleCard, Category, Comment, JournalistMe, Me, MyPost, Page, Place } from './types';
import { useEffect, useState } from 'react';
import { useSettings } from '../store/settings';

/** Pages loaded 15 at a time — never the whole feed (low-bandwidth friendly). */
const PAGE = 15;

export function useCategories() {
  return useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories'), staleTime: 3600_000 });
}

export function useFeed(tab: string) {
  const lang = useSettings((s) => s.language);
  const placeIds = useSettings((s) => s.places.map((p) => p.id).join(','));
  return useInfiniteQuery({
    queryKey: ['feed', tab, lang, placeIds],
    queryFn: ({ pageParam }) => api<Page>(`/feed${qs({ tab, lang, locationIds: placeIds, cursor: pageParam, limit: PAGE })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Stories filtered by place and/or category (Explore screens). */
export function useArticles(filter: { locationId?: string; category?: string; breaking?: boolean; authorId?: string }) {
  const lang = useSettings((s) => s.language);
  return useInfiniteQuery({
    queryKey: ['articles', filter, lang],
    queryFn: ({ pageParam }) => api<Page>(`/articles${qs({ ...filter, lang, cursor: pageParam, limit: PAGE })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useSearch(q: string) {
  const lang = useSettings((s) => s.language);
  return useInfiniteQuery({
    queryKey: ['search', q, lang],
    enabled: q.trim().length >= 2,
    queryFn: ({ pageParam }) => api<Page>(`/search${qs({ q: q.trim(), lang, cursor: pageParam, limit: PAGE })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useSuggest(q: string) {
  return useQuery({
    queryKey: ['suggest', q],
    enabled: q.trim().length >= 2,
    queryFn: () => api<{ locations: Place[]; tags: string[] }>(`/search/suggest${qs({ q: q.trim() })}`),
    staleTime: 60_000,
  });
}

export function useArticle(slug: string, lang: string) {
  return useQuery({ queryKey: ['article', slug, lang], queryFn: () => api<ArticleCard>(`/articles/${encodeURIComponent(slug)}${qs({ lang })}`) });
}

export function useLocations(parentId?: string) {
  return useQuery({ queryKey: ['locations', parentId ?? 'root'], queryFn: () => api<Place[]>(`/locations${qs({ parentId })}`), staleTime: 86400_000 });
}

export function useMe() {
  const loggedIn = useAuth((s) => s.loggedIn);
  return useQuery({ queryKey: ['me'], enabled: loggedIn, queryFn: () => api<Me>('/me') });
}

export function useHistory() {
  const lang = useSettings((s) => s.language);
  return useQuery({ queryKey: ['history', lang], queryFn: () => api<ArticleCard[]>(`/me/history${qs({ lang })}`) });
}

// ---------- actions ----------

/** Save for offline reading (always on the phone; also synced to the account when logged in). */
export function useToggleSave() {
  const { save, unsave } = useSettings.getState();
  const lang = useSettings((s) => s.language);
  return async (a: ArticleCard, on: boolean) => {
    if (on) {
      // make sure we keep the full text for offline reading
      const full = a.body ? a : await api<ArticleCard>(`/articles/${encodeURIComponent(a.slug)}${qs({ lang })}`).catch(() => a);
      save(full);
    } else unsave(a.id);
    if (useAuth.getState().loggedIn) api(`/me/bookmarks/${a.id}`, { method: on ? 'PUT' : 'DELETE' }).catch(() => undefined);
  };
}

/** Share as a branded picture card (falls back to text). */
export { shareArticle } from '../share/ShareCard';

export function markRead(id: string) {
  if (useAuth.getState().loggedIn) api(`/articles/${id}/read`, { method: 'POST' }).catch(() => undefined);
}

/** The reader's latest reactions in this session, by story. Feed lists are cached, so when a story card is shown again
 *  (after scrolling away and back) it must use the reaction just given, not the one in the old list. */
const myReactions = new Map<string, { mine: string | null; top: string[]; likeCount: number }>();
useAuth.subscribe((now, before) => { if (now.loggedIn !== before.loggedIn) myReactions.clear(); }); // signed out / another account

/** Facebook-style reactions with instant feedback; asks guests to log in. */
export function useReaction(a: ArticleCard, onNeedLogin: () => void) {
  const qc = useQueryClient();
  const from = (x: ArticleCard) => myReactions.get(x.id) ?? ({ mine: x.myReaction ?? (x.liked ? 'like' : null), top: x.topReactions ?? [], likeCount: x.likeCount });
  const [state, setState] = useState(from(a));
  useEffect(() => { setState(from(a)); }, [a.id, a.myReaction, a.liked, a.likeCount, (a.topReactions ?? []).join()]);
  const react = async (kind: string) => {
    if (!useAuth.getState().loggedIn) return onNeedLogin();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const prev = state;
    const next = kind === 'none' ? null : kind;
    const show = (v: typeof state) => { myReactions.set(a.id, v); setState(v); };
    show({
      mine: next,
      top: next && !prev.top.includes(next) ? [next, ...prev.top].slice(0, 3) : prev.top,
      likeCount: prev.likeCount + (next ? 1 : 0) - (prev.mine ? 1 : 0),
    });
    try {
      const r = await api<{ myReaction: string | null; topReactions: string[]; likeCount: number }>(`/articles/${a.id}/reaction`, { method: 'POST', body: { reaction: kind } });
      show({ mine: r.myReaction, top: r.topReactions ?? [], likeCount: r.likeCount });
      qc.invalidateQueries({ queryKey: ['article'] });
    } catch (e: any) {
      myReactions.delete(a.id);
      setState(prev);
      Alert.alert('MAVY NEWS', e?.message ?? 'Could not save');
    }
  };
  return { ...state, react };
}

export function useComments(articleId: string) {
  return useInfiniteQuery({
    queryKey: ['comments', articleId],
    queryFn: ({ pageParam }) => api<{ items: Comment[]; nextCursor: string | null }>(`/articles/${articleId}/comments${qs({ cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function reportArticle(id: string, reason: string, note?: string) {
  return api<{ received: boolean }>(`/articles/${id}/report`, { method: 'POST', body: { reason, note: note?.trim() || undefined } });
}

/** My citizen-journalist status, level and points (logged-in readers only). */
export function useJournalistMe() {
  const loggedIn = useAuth((s) => s.loggedIn);
  return useQuery({
    queryKey: ['journalist', 'me'], queryFn: () => api<JournalistMe>('/journalist/me'), enabled: loggedIn, staleTime: 10_000,
    // while the request waits for the admin, check every 20 seconds so the approval shows up straight away
    refetchInterval: (q) => (q.state.data?.state === 'PENDING' ? 20_000 : false),
  });
}
export function useMyPosts(enabled = true) {
  const loggedIn = useAuth((s) => s.loggedIn);
  return useQuery({ queryKey: ['journalist', 'posts'], queryFn: () => api<MyPost[]>('/journalist/posts?limit=50'), enabled: loggedIn && enabled });
}
export function useLeaderboard() {
  return useQuery({ queryKey: ['journalist', 'leaderboard'], queryFn: () => api<{ name: string; level: string; points: number; approvedPosts: number }[]>('/journalist/leaderboard'), staleTime: 300_000 });
}
