import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';

/** Instagram-style badge beside a citizen reporter's name: silver for Journalist, gold for Senior Journalist (Junior: none). */
export const BADGE = { JOURNALIST: '#9AA4B2', SENIOR: '#D4A017' } as const;

export function LevelBadge({ level, size = 15, style }: { level?: string | null; size?: number; style?: any }) {
  const color = level === 'SENIOR' ? BADGE.SENIOR : level === 'JOURNALIST' ? BADGE.JOURNALIST : null;
  if (!color) return null;
  return <MaterialIcons name="verified" size={size} color={color} style={[{ marginLeft: 3 }, style]}
    accessibilityLabel={level === 'SENIOR' ? 'Senior Journalist' : 'Journalist'} />;
}
