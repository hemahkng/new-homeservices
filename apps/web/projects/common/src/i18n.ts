import { computed, effect, inject, Injectable, signal } from '@angular/core';
import type { Lang } from '@hs/shared';
import { Prefs } from './prefs';

type Dict = Record<string, string>;

/**
 * Runtime translations: public/i18n/<lang>.json, one flat file per language, English as the fallback.
 * Changing a text needs no new app release when the files are served from the CDN.
 */
@Injectable({ providedIn: 'root' })
export class I18n {
  private readonly prefs = inject(Prefs);
  private readonly dicts = signal<Partial<Record<Lang, Dict>>>({});
  private readonly current = computed(() => this.dicts()[this.prefs.lang()] ?? {});

  constructor() {
    effect(() => void this.load(this.prefs.lang()));
  }

  async load(lang: Lang): Promise<void> {
    if (this.dicts()[lang]) return;
    const res = await fetch(`i18n/${lang}.json`).catch(() => null);
    if (!res?.ok) return;
    const dict = (await res.json()) as Dict;
    this.dicts.update((d) => ({ ...d, [lang]: dict }));
  }

  has(key: string): boolean {
    return key in this.current() || key in (this.dicts().en ?? {});
  }

  t(key: string, params?: Record<string, string | number>): string {
    let text = this.current()[key] ?? this.dicts().en?.[key] ?? '';
    for (const [k, v] of Object.entries(params ?? {})) text = text.replaceAll(`{${k}}`, String(v));
    return text;
  }

  /** ₹249 — paise shown only when there are any. */
  money(paise: number): string {
    const digits = paise % 100 ? 2 : 0;
    return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  }

  /** Date parts in the user's language, always in Indian time. */
  date(value: string | Date, opts: Intl.DateTimeFormatOptions): string {
    return new Intl.DateTimeFormat(`${this.prefs.locale()}-u-nu-latn`, { timeZone: 'Asia/Kolkata', ...opts }).format(new Date(value));
  }

  slot(start: string, end: string): string {
    const hour = (v: string) => this.date(v, { hour: 'numeric', hour12: true });
    const day = (v: string) => this.date(v, { day: 'numeric', month: 'short' });
    if (day(start) !== day(end)) return `${hour(start)} – ${day(end)}, ${hour(end)}`; // work over several days
    return `${hour(start)} – ${hour(end)}`;
  }
}
