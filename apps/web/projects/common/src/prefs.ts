import { effect, Injectable, signal } from '@angular/core';
import type { Lang } from '@hs/shared';

/** localStorage that never throws (private mode, blocked storage). */
export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(`hs.${key}`);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown): void {
    try {
      if (value === null || value === undefined) localStorage.removeItem(`hs.${key}`);
      else localStorage.setItem(`hs.${key}`, JSON.stringify(value));
    } catch {
      /* the app still works, it just forgets on restart */
    }
  },
};

export interface Area {
  orgId: string;
  name: string;
  /** Written into addresses, because the vendor may read another language. */
  nameEn: string;
  lat: number;
  lng: number;
}

export const LANGS: { code: Lang; name: string; locale: string }[] = [
  { code: 'ta', name: 'தமிழ்', locale: 'ta-IN' },
  { code: 'te', name: 'తెలుగు', locale: 'te-IN' },
  { code: 'kn', name: 'ಕನ್ನಡ', locale: 'kn-IN' },
  { code: 'ml', name: 'മലയാളം', locale: 'ml-IN' },
  { code: 'hi', name: 'हिन्दी', locale: 'hi-IN' },
  { code: 'en', name: 'English', locale: 'en-IN' },
];

/** Choices made on the first screens: language, voice-and-picture mode, area. Kept on the device. */
@Injectable({ providedIn: 'root' })
export class Prefs {
  readonly lang = signal<Lang>(store.get<Lang>('lang', deviceLang()));
  readonly voiceMode = signal<boolean>(store.get('voice', false));
  readonly area = signal<Area | null>(store.get<Area | null>('area', null));
  readonly welcomed = signal<boolean>(store.get('welcomed', false));

  constructor() {
    effect(() => {
      store.set('lang', this.lang());
      document.documentElement.lang = this.lang();
    });
    effect(() => {
      store.set('voice', this.voiceMode());
      document.documentElement.classList.toggle('voice', this.voiceMode());
    });
    effect(() => store.set('area', this.area()));
    effect(() => store.set('welcomed', this.welcomed()));
  }

  locale(lang: Lang = this.lang()): string {
    return LANGS.find((l) => l.code === lang)!.locale;
  }
}

function deviceLang(): Lang {
  const code = (navigator.language ?? '').slice(0, 2);
  return LANGS.find((l) => l.code === code && code !== 'en')?.code ?? 'ta';
}
