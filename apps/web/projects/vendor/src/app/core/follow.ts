import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';
import { API, locate } from '@hs/web';

export interface Place { lat: number; lng: number }
const EVERY_MS = 10000;
const Background = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

/**
 * Reports the phone's position until the returned function is called: while the vendor is on the way to one job, never else.
 * In the phone app this goes on when the map is in front or the screen is off; a notification says so the whole time.
 */
export function follow(text: { title: string; message: string }, report: (p: Place, background: boolean) => void): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  const ask = () => void locate().then((p) => p && !stopped && report(p, false));
  const simple = () => {
    if (stopped || timer) return;
    ask();
    timer = setInterval(ask, EVERY_MS);
  };
  let watcher: Promise<string> | undefined;
  if (Capacitor.isNativePlatform()) {
    let last = 0;
    watcher = Background.addWatcher({ backgroundTitle: text.title, backgroundMessage: text.message, requestPermissions: true, stale: false, distanceFilter: 0 }, (p, error) => {
      if (error) return simple(); // refused: at least while the app is open, if that is allowed
      if (stopped || !p || p.simulated || Date.now() - last < EVERY_MS) return;
      last = Date.now();
      report({ lat: p.latitude, lng: p.longitude }, document.hidden);
    });
    watcher.catch(simple);
  } else simple();
  return () => {
    stopped = true;
    clearInterval(timer);
    void watcher?.then((id) => Background.removeWatcher({ id })).catch(() => undefined);
  };
}

/** Android holds back the page's own requests after some minutes in the background; the phone's own client is not held back. */
export async function reportNatively(path: string, token: string | null, body: Place): Promise<{ tracking: boolean } | null> {
  const base = API.startsWith('http') ? API : location.origin + API;
  const r = await CapacitorHttp.post({ url: `${base}/${path}`, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, data: body, connectTimeout: 8000, readTimeout: 8000 });
  return r.status < 300 ? (r.data as { tracking: boolean }) : null;
}
