/**
 * Live updates: new screens and fixes reach phones without a Play Store build.
 * The app asks www.mavynews.com for a newer version of its screens when it opens and whenever it
 * comes back to the front. A new version downloads quietly; it is switched on the next time the
 * app comes back to the front (a short splash), so nobody loses what they are reading.
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Updates from 'expo-updates';

let ready = false;   // a new version is downloaded and waiting
let busy = false;

async function check() {
  if (!Updates.isEnabled || __DEV__ || busy || ready) return;
  busy = true;
  try {
    const r = await Updates.checkForUpdateAsync();
    if (r.isAvailable) {
      const f = await Updates.fetchUpdateAsync();
      if (f.isNew) ready = true;
    }
  } catch {
    // no internet or server busy: try again next time
  } finally {
    busy = false;
  }
}

export function useLiveUpdates() {
  useEffect(() => {
    check();
    let left = 0;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') { left = Date.now(); return; }
      // back in front: switch to the new version if one is waiting (only after a real break)
      if (ready && Date.now() - left > 5000) { Updates.reloadAsync().catch(() => undefined); return; }
      check();
    });
    const timer = setInterval(check, 30 * 60 * 1000);
    return () => { sub.remove(); clearInterval(timer); };
  }, []);
}

/** Short label for the Profile page, e.g. "live update 18 Dec 09:40" (empty when running the installed version). */
export function liveUpdateLabel(): string {
  if (!Updates.isEnabled || Updates.isEmbeddedLaunch || !Updates.createdAt) return '';
  const d = Updates.createdAt;
  const m = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()];
  return `· update ${d.getDate()} ${m} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}
