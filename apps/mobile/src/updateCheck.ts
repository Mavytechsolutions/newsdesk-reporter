/**
 * Tells readers when a newer version is on the Play Store.
 * Normal update: a message with "Update" and "Later", at most once a day.
 * Required update (admin sets a minimum): the message has only "Update".
 */
import { useEffect } from 'react';
import { Alert, AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './api/client';
import { useSettings } from './store/settings';

const mine = () => Number(String(process.env.EXPO_PUBLIC_APP_VERSION ?? '').split('.').pop()) || 0;

export function useUpdateCheck(enabled: boolean) {
  const te = useSettings((s) => s.language) === 'te';
  useEffect(() => {
    if (!enabled || Platform.OS !== 'android' || !mine()) return;
    let showing = false;
    const check = async () => {
      if (showing) return;
      const v = await api<{ latest: number; minimum: number; storeUrl: string }>('/app/version').catch(() => null);
      if (!v || mine() >= v.latest) return;
      const must = mine() < v.minimum;
      const today = new Date().toISOString().slice(0, 10);
      if (!must && (await AsyncStorage.getItem('updateAskedOn')) === today) return;
      if (!must && showing) return;
      await AsyncStorage.setItem('updateAskedOn', today);
      showing = true;
      const go = () => { showing = false; Linking.openURL(`market://details?id=in.mavynews.app`).catch(() => Linking.openURL(v.storeUrl)); };
      Alert.alert(
        te ? 'కొత్త వెర్షన్ వచ్చింది' : 'New version available',
        te ? 'MAVY NEWS యాప్‌ను అప్‌డేట్ చేయండి — కొత్త సదుపాయాలు, మెరుగైన పనితీరు.' : 'Please update MAVY NEWS for the newest features and fixes.',
        must ? [{ text: te ? 'అప్‌డేట్' : 'Update', onPress: go }] : [{ text: te ? 'తర్వాత' : 'Later', style: 'cancel', onPress: () => { showing = false; } }, { text: te ? 'అప్‌డేట్' : 'Update', onPress: go }],
        { cancelable: !must, onDismiss: () => { showing = false; } },
      );
    };
    check().catch(() => undefined);
    // a required update is asked again every time the app comes back to the screen
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check().catch(() => undefined); });
    return () => sub.remove();
  }, [enabled]);
}
