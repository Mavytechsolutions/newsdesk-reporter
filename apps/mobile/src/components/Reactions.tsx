/**
 * Facebook-style reactions. Tap = Like (tap again to remove). Press and hold = choose 👍 ❤️ 😂 😮 😢 😡.
 * Next to the button: the story's top reactions and the total, like "👍❤️😂 24".
 */
import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { T } from './ui';
import { useTheme } from '../theme';
import { useSettings } from '../store/settings';

export const REACTIONS = [
  { kind: 'like', emoji: '👍', en: 'Like', te: 'లైక్', color: '#2563EB' },
  { kind: 'love', emoji: '❤️', en: 'Love', te: 'ప్రేమ', color: '#E11D48' },
  { kind: 'haha', emoji: '😂', en: 'Haha', te: 'హహ', color: '#D97706' },
  { kind: 'wow', emoji: '😮', en: 'Wow', te: 'వావ్', color: '#D97706' },
  { kind: 'sad', emoji: '😢', en: 'Sad', te: 'బాధ', color: '#D97706' },
  { kind: 'angry', emoji: '😡', en: 'Angry', te: 'కోపం', color: '#EA580C' },
] as const;
export type ReactionKind = (typeof REACTIONS)[number]['kind'];
const find = (k?: string | null) => REACTIONS.find((r) => r.kind === k);
const compact = (n: number) => (n >= 100000 ? `${(n / 100000).toFixed(1)}L` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

/** The little row "👍❤️😂 24" */
export function ReactionSummary({ top, count, size = 12 }: { top?: string[]; count: number; size?: number }) {
  const th = useTheme();
  if (!count) return null;
  const icons = (top?.length ? top : ['like']).map((k) => find(k)?.emoji).filter(Boolean).join('');
  return <T size={size} color={th.muted}>{icons} {compact(count)}</T>;
}

export function ReactionButton({ mine, top, count, onReact, compactLook }: {
  mine?: string | null; top?: string[]; count: number; onReact: (k: ReactionKind | 'none') => void; compactLook?: boolean;
}) {
  const th = useTheme();
  const te = useSettings((s) => s.language) === 'te';
  const [open, setOpen] = useState(false);
  const cur = find(mine);
  return (
    <>
      <Pressable onPress={() => onReact(mine ? 'none' : 'like')} onLongPress={() => setOpen(true)} delayLongPress={300} hitSlop={6}
        accessibilityRole="button" accessibilityLabel={`${cur ? (te ? cur.te : cur.en) : te ? 'లైక్' : 'Like'}, ${count}. ${te ? 'ఎంచుకోవడానికి నొక్కి పట్టుకోండి' : 'Press and hold to choose a reaction'}`}
        style={styles.btn}>
        {cur ? <T size={compactLook ? 19 : 20}>{cur.emoji}</T> : <Ionicons name="thumbs-up-outline" size={21} color={th.text} />}
        {compactLook ? (
          count > 0 ? <T size={12} color={cur ? cur.color : th.muted} style={{ marginLeft: 4 }}>{(top?.length ? top : ['like']).slice(0, 2).map((k) => find(k)?.emoji).join('')} {compact(count)}</T> : null
        ) : (
          <T bold size={14} color={cur ? cur.color : th.text} style={{ marginLeft: 6 }}>{cur ? (te ? cur.te : cur.en) : te ? 'లైక్' : 'Like'}</T>
        )}
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <View style={[styles.bar, { backgroundColor: th.card }]}>
            {REACTIONS.map((r) => (
              <Pressable key={r.kind} onPress={() => { setOpen(false); onReact(r.kind); }} accessibilityRole="button" accessibilityLabel={te ? r.te : r.en}
                style={({ pressed }) => [styles.pick, mine === r.kind && { backgroundColor: th.bg }, pressed && { transform: [{ scale: 1.25 }] }]}>
                <T size={30}>{r.emoji}</T>
                <T size={10} color={th.muted}>{te ? r.te : r.en}</T>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 6 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.25)', justifyContent: 'center', alignItems: 'center' },
  bar: { flexDirection: 'row', borderRadius: 40, paddingHorizontal: 8, paddingVertical: 6, elevation: 8, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12 },
  pick: { alignItems: 'center', paddingHorizontal: 6, paddingVertical: 4, borderRadius: 24 },
});
