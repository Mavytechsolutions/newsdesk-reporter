/**
 * Tells readers when a newer version is on the Play Store.
 * Normal update: a message with "Update" and "Later", at most once a day.
 * Required update (admin sets a minimum): the message has only "Update".
 */
import { useEffect } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './api/client';
import { useSettings } from './store/settings';

const mine = () => Number(String(process.env.EXPO_PUBLIC_APP_VERSION ?? '').split('.').pop()) || 0;

export function useUpdateCheck(enabled: boolean) {
  const te = useSettings((s) => s.language) === 'te';
  useEffect(() => {
    if (!enabled || Platform.OS !== 'android' || !mine()) return;
    (async () => {
      const v = await api<{ latest: number; minimum: number; storeUrl: string }>('/app/version').catch(() => null);
      if (!v || mine() >= v.latest) return;
      const must = mine() < v.minimum;
      const today = new Date().toISOString().slice(0, 10);
      if (!must && (await AsyncStorage.getItem('updateAskedOn')) === today) return;
      await AsyncStorage.setItem('updateAskedOn', today);
      const go = () => Linking.openURL(`market://details?id=in.mavynews.app`).catch(() => Linking.openURL(v.storeUrl));
      Alert.alert(
        te ? 'కొత్త వెర్షన్ వచ్చింది' : 'New version available',
        te ? 'MAVY NEWS యాప్‌ను అప్‌డేట్ చేయండి — కొత్త సదుపాయాలు, మెరుగైన పనితీరు.' : 'Please update MAVY NEWS for the newest features and fixes.',
        must ? [{ text: te ? 'అప్‌డేట్' : 'Update', onPress: go }] : [{ text: te ? 'తర్వాత' : 'Later', style: 'cancel' }, { text: te ? 'అప్‌డేట్' : 'Update', onPress: go }],
        { cancelable: !must },
      );
    })();
  }, [enabled]);
}
