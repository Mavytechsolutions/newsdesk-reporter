/**
 * Phone notifications. After the first-time setup the app asks once for permission, then sends this phone's
 * notification address to the server (again after login, so it is linked to the person).
 * Tapping a notification opens the screen it is about (for example the journalist desk after approval).
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { api, useAuth } from './api/client';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function register() {
  if (Platform.OS === 'web') return;
  await Notifications.setNotificationChannelAsync('default', {
    name: 'MAVY NEWS', importance: Notifications.AndroidImportance.HIGH, sound: 'default', vibrationPattern: [0, 250, 150, 250],
  }).catch(() => undefined);
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return;
  const t = await Notifications.getDevicePushTokenAsync();
  await api('/me/push-token', { method: 'PUT', body: { token: String(t.data), platform: Platform.OS } });
}

/** Call once inside the navigation container. `open` moves to a screen by name (with params). */
/** Who is signed in (the account id inside the login token), so the phone is re-linked when the account changes —
 *  for example when the owner signs in to the Admin panel, office notifications must come to this phone. */
function accountOf(token: string | null): string {
  try {
    const part = (token ?? '').split('.')[1];
    if (!part) return '';
    const json = typeof atob === 'function' ? atob(part.replace(/-/g, '+').replace(/_/g, '/')) : '';
    return String(JSON.parse(json).sub ?? '');
  } catch { return ''; }
}

export function usePushNotifications(enabled: boolean, open: (screen: string, params?: Record<string, string>) => void) {
  const loggedIn = useAuth((s) => s.loggedIn);
  const account = useAuth((s) => accountOf(s.access));
  useEffect(() => {
    if (enabled) register().catch(() => undefined); // no Firebase / no permission: the app works as before
  }, [enabled, loggedIn, account]);
  useEffect(() => {
    const go = (r: Notifications.NotificationResponse | null) => {
      const data = r?.notification.request.content.data as Record<string, unknown> | undefined;
      if (!data) return;
      // breaking alert about a story → open that story; other messages name their screen
      if (typeof data.slug === 'string') setTimeout(() => open('Article', { slug: data.slug as string }), 300);
      else if (typeof data.screen === 'string') setTimeout(() => open(data.screen as string), 300);
    };
    Notifications.getLastNotificationResponseAsync().then(go).catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener(go);
    return () => sub.remove();
  }, []);
}
