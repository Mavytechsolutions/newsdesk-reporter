/**
 * The app's version, e.g. "1.0.59321". Read from the installed app itself, so it stays right
 * after a live (over-the-air) update, which changes the screens but not the installed version.
 */
import { Platform } from 'react-native';
import * as Application from 'expo-application';

export const APP_VERSION: string =
  (Platform.OS !== 'web' && Application.nativeApplicationVersion) || process.env.EXPO_PUBLIC_APP_VERSION || 'dev';

/** The last number of the version, e.g. 59321 (0 when unknown). */
export const APP_BUILD: number = Number(APP_VERSION.split('.').pop()) || 0;
