/** The MAVY NEWS logo. It has a white background, so on dark bars it sits on a small white plate. */
import React from 'react';
import { Image, View, type ViewStyle } from 'react-native';

const RATIO = 600 / 260;
export const LOGO = require('../../assets/logo.png');
export const LOGO_FULL = require('../../assets/logo-full.png');

export function Logo({ height = 28, plate = true, style }: { height?: number; plate?: boolean; style?: ViewStyle }) {
  const img = <Image source={LOGO} style={{ height, width: height * RATIO }} resizeMode="contain" accessibilityLabel="MAVY NEWS" />;
  if (!plate) return <View style={style}>{img}</View>;
  const pad = Math.max(2, Math.round(height * 0.12));
  return <View style={[{ backgroundColor: '#fff', borderRadius: Math.round(height * 0.22), paddingHorizontal: pad + 2, paddingVertical: pad, alignSelf: 'flex-start' }, style]}>{img}</View>;
}
