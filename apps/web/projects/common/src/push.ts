import { HttpClient } from '@angular/common/http';
import { effect, inject, Injectable, untracked } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { NavController } from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { API, APP, Session } from './session';

/**
 * Messages that arrive while the app is closed (Firebase). Only in the installed Android and iPhone apps; in a browser
 * nothing happens here and SMS does the job. The plugin is loaded only when needed, so the website stays small.
 */
@Injectable({ providedIn: 'root' })
export class Push {
  private readonly http = inject(HttpClient);
  private readonly session = inject(Session);
  private readonly nav = inject(NavController);
  private readonly app = inject(APP);
  private readonly native = Capacitor.isNativePlatform();
  private started = false;

  constructor() {
    if (!this.native) return;
    effect(() => {
      // A vendor lives from offers, so they are asked at once. A customer is asked after the first booking.
      if (this.session.loggedIn()) void untracked(() => this.start(this.app.kind === 'vendor'));
    });
  }

  /** Asks for permission if the phone has not been asked before, then tells our server about this phone. */
  async start(ask: boolean): Promise<void> {
    if (!this.native) return;
    try {
      const { FirebaseMessaging, Importance } = await import('@capacitor-firebase/messaging');
      let may = (await FirebaseMessaging.checkPermissions()).receive;
      if (may !== 'granted' && ask) may = (await FirebaseMessaging.requestPermissions()).receive;
      if (may !== 'granted') return;
      if (!this.started) {
        this.started = true;
        if (Capacitor.getPlatform() === 'android') {
          await FirebaseMessaging.createChannel({ id: 'offers', name: 'New jobs', importance: Importance.Max, vibration: true });
          await FirebaseMessaging.createChannel({ id: 'updates', name: 'Bookings', importance: Importance.High });
        }
        await FirebaseMessaging.addListener('tokenReceived', ({ token }) => void this.tell(token));
        await FirebaseMessaging.addListener('notificationActionPerformed', ({ notification }) => {
          const url = (notification.data as { url?: unknown } | undefined)?.url;
          if (typeof url === 'string' && /^\/(?![/\\])/.test(url)) void this.nav.navigateRoot(url);
        });
      }
      await this.tell((await FirebaseMessaging.getToken()).token);
    } catch (e) {
      console.warn('push is not available', e); // SMS still reaches the person
    }
  }

  private async tell(token: string): Promise<void> {
    if (!this.session.loggedIn()) return;
    await firstValueFrom(this.http.post(`${API}/auth/push`, { token, deviceId: this.session.deviceId, platform: Capacitor.getPlatform() })).catch(() => undefined);
  }
}
