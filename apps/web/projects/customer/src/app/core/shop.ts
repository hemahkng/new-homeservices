import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { Api } from './api';
import { Address, Category, Service, Slot, Variant } from './models';
import { I18n, iconFor, Prefs, store } from '@hs/web';

export interface CartLine { service: Service; variant: Variant; qty: number }

/** Catalog for the chosen area, the guest cart, and the choices of the booking in progress. */
@Injectable({ providedIn: 'root' })
export class Shop {
  private readonly api = inject(Api);
  private readonly prefs = inject(Prefs);
  private readonly i = inject(I18n);

  readonly catalog = signal<Category[] | null>(null);
  readonly catalogFailed = signal(false);
  readonly cashAllowed = signal(true);
  readonly couponsOn = signal(false);
  /** The branch's cancellation fee, shown before booking. */
  readonly cancelRule = signal<{ hours: number; latePaise: number; onTheWayPaise: number } | null>(null);
  private loadedFor = '';

  /** variantId → quantity. Kept on the device, so a guest never loses the cart. */
  private readonly qtys = signal<Record<string, number>>(store.get('cart', {}));
  readonly address = signal<Address | null>(null);
  readonly slot = signal<Slot | null>(null);

  readonly services = computed(() => (this.catalog() ?? []).flatMap((c) => c.subcategories.flatMap((s) => s.services)));
  readonly lines = computed<CartLine[]>(() =>
    this.services().flatMap((service) =>
      service.variants.filter((v) => this.qtys()[v.id]).map((variant) => ({ service, variant, qty: this.qtys()[variant.id] })),
    ),
  );
  readonly items = computed(() => this.lines().map((l) => ({ variantId: l.variant.id, qty: l.qty })));
  readonly count = computed(() => this.lines().reduce((n, l) => n + l.qty, 0));
  readonly total = computed(() => this.lines().reduce((n, l) => n + l.qty * l.variant.pricePaise, 0));

  constructor() {
    effect(() => store.set('cart', this.qtys()));
    const orgId = computed(() => this.prefs.area()?.orgId);
    effect(() => {
      const org = orgId();
      const lang = this.prefs.lang();
      if (org) void this.load(org, lang);
    });
  }

  async load(orgId = this.prefs.area()!.orgId, lang = this.prefs.lang()): Promise<void> {
    const key = `${orgId}:${lang}`;
    this.catalogFailed.set(false);
    this.loadedFor = key;
    try {
      const [catalog, config, areas] = await Promise.all([this.api.catalog(orgId, lang), this.api.config(orgId), this.api.areas(lang)]);
      if (this.loadedFor !== key) return; // the user switched again meanwhile
      this.catalog.set(catalog);
      // The town's name follows the language too.
      const name = areas.find((a) => a.orgId === orgId)?.name;
      if (name) this.prefs.area.update((a) => (a ? { ...a, name } : a));
      const rule = config.features['CANCEL_FEE'];
      this.cancelRule.set(rule?.enabled && (rule.config['latePaise'] || rule.config['onTheWayPaise']) ? { hours: Number(rule.config['lateHours'] ?? 0), latePaise: Number(rule.config['latePaise'] ?? 0), onTheWayPaise: Number(rule.config['onTheWayPaise'] ?? 0) } : null);
      this.couponsOn.set(config.features['COUPONS']?.enabled ?? false);
      this.cashAllowed.set(config.features['CASH_PAYMENT']?.enabled ?? false);
    } catch {
      if (this.loadedFor === key) this.catalogFailed.set(true);
    }
  }

  /** The drawing for a service: from its own name, else from the group or trade it belongs to. */
  /** 45 → about 45 minutes, 240 → about 4 hours */
  time(minutes: number): string {
    return minutes >= 120 && minutes % 30 === 0 ? this.i.t('price.hours', { n: minutes / 60 }) : this.i.t('price.minutes', { n: minutes });
  }

  icon(serviceId: string, variantCode = ''): string {
    for (const c of this.catalog() ?? []) for (const g of c.subcategories) for (const s of g.services) {
      if (s.id === serviceId) return iconFor(variantCode, s.code, g.code, c.code);
    }
    return 'tool';
  }

  /** Still offered here today? */
  sells(variantId: string): boolean {
    return (this.catalog() ?? []).some((c) => c.subcategories.some((g) => g.services.some((s) => s.variants.some((v) => v.id === variantId))));
  }

  qty(variantId: string): number {
    return this.qtys()[variantId] ?? 0;
  }

  setQty(variantId: string, qty: number): void {
    this.slot.set(null); // a different job may need a different vendor or time
    this.qtys.update((q) => {
      const { [variantId]: _, ...rest } = q;
      return qty > 0 ? { ...rest, [variantId]: Math.min(qty, 20) } : rest;
    });
  }

  clearBooking(): void {
    this.qtys.set({});
    this.slot.set(null);
  }

  /** Every word must match somewhere in the names or everyday words, in any language. */
  search(text: string): Service[] {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return this.services()
      .map((s) => ({ s, hits: words.filter((w) => s.search.includes(w)).length }))
      .filter((r) => r.hits > 0 && r.hits >= Math.ceil(words.length / 2))
      .sort((a, b) => b.hits - a.hits)
      .map((r) => r.s);
  }
}
