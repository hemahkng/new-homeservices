import { HttpClient, HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { computed, inject, Injectable, InjectionToken, signal } from '@angular/core';
import { catchError, firstValueFrom, from, switchMap, throwError } from 'rxjs';
import { Prefs, store } from './prefs';

export const API = (document.querySelector<HTMLMetaElement>('meta[name=api-base]')?.content ?? '') + '/api/v1';

/** Which app this is, and where to go after the first screen and after login. Provided once in each app's config. */
export interface AppIdentity { kind: 'customer' | 'vendor' | 'staff'; afterWelcome: () => string; afterLogin: string }
export const APP = new InjectionToken<AppIdentity>('APP');

export interface Me { id: string; kind: string; name: string | null; lang: string; voiceMode: boolean; isNew?: boolean }
export interface TokenPair { accessToken: string; refreshToken: string; user: Me }

/** Login state and tokens. Several requests failing together share one refresh. */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly http = inject(HttpClient);
  private readonly prefs = inject(Prefs);
  private readonly app = inject(APP);
  private readonly tokens = signal<{ a: string; r: string } | null>(store.get('tokens', null));
  readonly user = signal<Me | null>(store.get<Me | null>('user', null));
  readonly loggedIn = computed(() => this.tokens() !== null);
  private refreshing: Promise<string | null> | null = null;

  get accessToken(): string | null {
    return this.tokens()?.a ?? null;
  }

  get deviceId(): string {
    let id = store.get<string | null>('device', null);
    if (!id) {
      id = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      store.set('device', id);
    }
    return id;
  }

  sendOtp(mobile: string, channel: 'SMS' | 'VOICE'): Promise<{ sent: true; devCode?: string }> {
    return firstValueFrom(this.http.post<{ sent: true; devCode?: string }>(`${API}/auth/otp/send`, { mobile, channel, lang: this.prefs.lang() }));
  }

  async verifyOtp(mobile: string, code: string): Promise<Me> {
    const pair = await firstValueFrom(
      this.http.post<TokenPair>(`${API}/auth/otp/verify`, { mobile, code, app: this.app.kind, deviceId: this.deviceId, lang: this.prefs.lang() }),
    );
    this.accept(pair);
    // The language and mode chosen on the first screen now belong to the account too (used for calls and SMS).
    await this.saveProfile({ lang: this.prefs.lang(), voiceMode: this.prefs.voiceMode() }).catch(() => undefined);
    return pair.user;
  }

  async saveProfile(patch: { name?: string; lang?: string; voiceMode?: boolean }): Promise<void> {
    if (!this.loggedIn()) return;
    const me = await firstValueFrom(this.http.patch<Me>(`${API}/auth/me`, patch));
    this.setUser(me);
  }

  refresh(): Promise<string | null> {
    const t = this.tokens();
    if (!t) return Promise.resolve(null);
    this.refreshing ??= firstValueFrom(
      this.http.post<TokenPair>(`${API}/auth/refresh`, { refreshToken: t.r, deviceId: this.deviceId }),
    )
      .then((pair) => {
        this.accept(pair);
        return pair.accessToken;
      })
      .catch((e: HttpErrorResponse) => {
        if (e.status === 401) this.clear(); // offline is not a logout
        return null;
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  async logout(): Promise<void> {
    const t = this.tokens();
    if (t) await firstValueFrom(this.http.post(`${API}/auth/logout`, { refreshToken: t.r, deviceId: this.deviceId })).catch(() => undefined);
    this.clear();
  }

  private accept(pair: TokenPair): void {
    const t = { a: pair.accessToken, r: pair.refreshToken };
    this.tokens.set(t);
    store.set('tokens', t);
    this.setUser(pair.user);
  }

  private setUser(me: Me): void {
    this.user.set(me);
    store.set('user', me);
  }

  private clear(): void {
    this.tokens.set(null);
    this.user.set(null);
    store.set('tokens', null);
    store.set('user', null);
  }
}

/** Adds the token and language; on an expired token refreshes once and repeats the request. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const session = inject(Session);
  const lang = inject(Prefs).lang();
  const withHeaders = (r: HttpRequest<unknown>, token: string | null) =>
    r.clone({ setHeaders: { 'Accept-Language': lang, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (/\/auth\/(otp|refresh)/.test(req.url)) return next(withHeaders(req, null));
  return next(withHeaders(req, session.accessToken)).pipe(
    catchError((e: HttpErrorResponse) => {
      if (e.status !== 401 || !session.loggedIn()) return throwError(() => e);
      return from(session.refresh()).pipe(switchMap((token) => (token ? next(withHeaders(req, token)) : throwError(() => e))));
    }),
  );
};
