import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Art, iconFor, LANGS, Prefs, Qty } from '@hs/web';
import { Page } from '../core/page';
import { PinMap } from '../shared/bits';
import type { Lead } from './calls';
import type { Candidate } from './order';

interface Service { id: string; code: string; name: string; search: string; variants: { id: string; code: string; name: string; pricePaise: number }[] }
interface Slot { start: string; end: string; vendors: number; days: number; parts: number }
const ymd = (n: number) => new Date(Date.now() + n * 86400000 + 330 * 60000).toISOString().slice(0, 10);

/** The whole phone booking on one screen, in the order people talk: who, what, where, when, who goes. */
@Component({
  imports: [Art, FormsModule, Qty, PinMap],
  template: `
    <div class="page"><h1>{{ i.t('menu.book') }}</h1>
      @if (!orgId()) { <p class="note">{{ i.t('app.pick_branch') }}</p> } @else {
      <div class="cols">
        <div class="stack">
          <section class="card stack"><h2>1. {{ i.t('book.who') }}</h2><div class="grid2">
            @if (lead(); as l) { <p class="field"><span>{{ i.t('login.mobile') }}</span><b class="num">{{ l.mobile }}</b></p> } @else { <label class="field"><span>{{ i.t('login.mobile') }}</span><input name="mobile" inputmode="numeric" maxlength="14" [(ngModel)]="mobile" /></label> }
            <label class="field"><span>{{ i.t('login.name') }}</span><input name="name" maxlength="80" [(ngModel)]="name" /></label>
            @if (!lead()) { <label class="field"><span>{{ i.t('book.lang') }}</span><select name="lang" [(ngModel)]="lang">@for (l of langs; track l.code) { <option [value]="l.code">{{ l.name }}</option> }</select></label> }
          </div></section>
          <section class="card stack"><h2>2. {{ i.t('book.what') }}</h2>
            <input type="search" class="find" name="find" [placeholder]="i.t('book.find')" [attr.aria-label]="i.t('book.find')" [(ngModel)]="find" />
            <div class="work">@for (s of shown(); track s.id) { <h3>{{ s.name }}</h3>@for (v of s.variants; track v.id) { <div class="row v"><hs-art [name]="icon(v.code, s.code)" [size]="36" /><span class="grow">{{ v.name }}</span><span class="num">{{ i.money(v.pricePaise) }}</span><hs-qty [qty]="qty()[v.id] ?? 0" [label]="v.name" (change)="setQty(v.id, $event)" /></div> } }</div>
          </section>
        </div>
        <div class="stack">
          <section class="card stack"><h2>3. {{ i.t('book.where') }}</h2><p class="muted">{{ i.t('book.pin') }}</p>
            <of-map [at]="at()" (moved)="at.set($event)" />
            <div class="grid2"><label class="field"><span>{{ i.t('address.line1') }}</span><input name="l1" maxlength="200" [(ngModel)]="line1" /></label><label class="field"><span>{{ i.t('address.area') }}</span><input name="area" maxlength="80" [(ngModel)]="area" /></label><label class="field"><span>{{ i.t('address.city') }}</span><input name="city" maxlength="80" [(ngModel)]="city" /></label><label class="field"><span>{{ i.t('address.pincode') }}</span><input name="pin" inputmode="numeric" maxlength="6" [(ngModel)]="pincode" /></label><label class="field"><span>{{ i.t('address.landmark') }}</span><input name="lm" maxlength="120" [(ngModel)]="landmark" /></label></div>
          </section>
          <section class="card stack"><h2>4. {{ i.t('book.when') }}</h2>
            @if (!hasWork()) { <p class="muted">{{ i.t('book.first_work') }}</p> } @else {
              <div class="tabs">@for (d of days; track d) { <button type="button" [class.on]="date() === d" (click)="date.set(d)">{{ when(d + 'T06:30:00Z') }}</button> }</div>
              <div class="slots">@for (s of slots(); track s.start) { <button type="button" [class.on]="slot() === s.start" [disabled]="!s.vendors" (click)="slot.set(s.start)"><b>{{ i.slot(s.start, s.end) }}</b>@if (s.days) { <span class="small">{{ i.t('order.days', { n: s.days }) }}</span> }<span class="small">{{ !s.vendors ? i.t('book.full') : s.parts > 1 ? i.t('book.parts', { n: s.parts }) : i.t('book.free', { n: s.vendors }) }}</span></button> }</div>
              @if (away()) { <p class="note bad">{{ i.t(away()!) }}</p> }
            }
          </section>
          @if (slot()) { <section class="card stack"><h2>5. {{ i.t('book.goes') }}</h2>
            <label class="row pick"><input type="radio" name="v" value="" [(ngModel)]="vendor" /><span><b>{{ i.t('book.auto') }}</b><br /><span class="muted">{{ i.t(parts() > 1 ? 'book.parts_sub' : 'book.auto_sub', { n: parts() }) }}</span></span></label>
            @for (c of vendors(); track c.membershipId) { <label class="row pick"><input type="radio" name="v" [value]="c.membershipId" [(ngModel)]="vendor" /><span><b>{{ c.name }}</b><br /><span class="muted">{{ i.t('order.cand', { km: c.distanceKm, n: c.jobsToday }) }} @if (c.rating) { · ★ {{ c.rating.toFixed(1) }} }</span></span></label> }</section> }
        </div>
      </div>
      <label class="field code"><span>{{ i.t('coupon.code') }}</span><input name="cc" maxlength="15" autocomplete="off" [ngModel]="coupon()" (ngModelChange)="coupon.set($event.toUpperCase().trim())" /><span class="muted small">{{ i.t('coupon.book_sub') }}</span></label>
      <div class="bar card row"><span class="grow sumx"><span class="muted">{{ i.t('order.total') }}</span> <b class="num tot">{{ i.money(total()) }}</b></span>@if (missing(); as m) { <span class="muted">{{ i.t('book.need_' + m) }}</span> }<button type="button" class="btn sun" [disabled]="busy() || !!missing()" (click)="book()">{{ i.t('book.do') }}</button></div>
      }
    </div>
  `,
  styles: `
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; } @media (max-width: 1000px) { .cols { grid-template-columns: minmax(0, 1fr); } }
    .code { max-width: 320px; } .find { min-height: 42px; padding: 6px 12px; border: 1px solid var(--edge); border-radius: 8px; } .work { max-height: 480px; overflow: auto; display: grid; gap: 4px; align-content: start; } .work h3 { margin-top: 10px; color: var(--muted); } .v { min-height: 50px; } .v hs-icon { color: var(--brinjal); }
    .slots { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; } .slots button { display: grid; padding: 8px; border: 1px solid var(--line); border-radius: 8px; background: #fff; } .slots button:disabled { opacity: 0.45; } .slots .on { background: var(--brinjal); color: #fff; }
    .pick { cursor: pointer; padding: 6px 0; } .pick input { width: 20px; height: 20px; } .bar { position: sticky; bottom: 14px; z-index: 800; box-shadow: 0 6px 24px rgb(20 24 45 / 0.18); } .tot { font-size: 22px; } .sumx { white-space: nowrap; } @media (max-width: 600px) { .bar { flex-wrap: wrap; padding: 10px 14px; } .bar .btn { width: 100%; } }
  `,
})
export class BookPage extends Page {
  protected readonly icon = iconFor;
  protected readonly langs = LANGS;
  protected readonly days = [0, 1, 2, 3, 4, 5, 6].map(ymd);
  protected readonly lead = signal<Lead | null>(null);
  protected readonly orgId = computed(() => this.lead()?.orgId ?? this.office.orgId());
  protected readonly mobile = signal('');
  protected readonly name = signal('');
  protected readonly lang = signal('ta');
  protected readonly find = signal('');
  protected readonly catalog = signal<Service[]>([]);
  protected readonly qty = signal<Record<string, number>>({});
  protected readonly at = signal({ lat: 13.05, lng: 80.24 });
  protected readonly line1 = signal('');
  protected readonly area = signal('');
  protected readonly city = signal('');
  protected readonly pincode = signal('');
  protected readonly coupon = signal('');
  protected readonly landmark = signal('');
  protected readonly date = signal(this.days[0]);
  protected readonly slots = signal<Slot[]>([]);
  protected readonly slot = signal<string | null>(null);
  protected readonly vendors = signal<Candidate[]>([]);
  protected readonly vendor = signal('');
  /** Why no times can be shown for this place. */
  protected readonly away = signal<string | null>(null);
  protected readonly shown = computed(() => {
    const words = this.find().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? this.catalog().filter((s) => words.some((w) => s.search.includes(w))) : this.catalog();
  });
  private readonly chosen = computed(() => this.catalog().flatMap((s) => s.variants.filter((v) => this.qty()[v.id]).map((v) => ({ s, v, n: this.qty()[v.id] }))));
  /** Work and quantities as the server wants them: more rooms can mean more days. */
  private readonly itemKey = computed(() => this.chosen().map((c) => `${c.v.id}:${c.n}`).sort().join(','));
  protected readonly parts = computed(() => this.slots().find((s) => s.start === this.slot())?.parts ?? 1);
  protected readonly total = computed(() => this.chosen().reduce((t, c) => t + c.n * c.v.pricePaise, 0));
  protected readonly missing = computed(() => {
    if (!this.lead() && !/^(\+?91)?[6-9]\d{9}$/.test(this.mobile().replace(/[\s-]/g, ''))) return 'mobile';
    if (!this.chosen().length) return 'work';
    if (!this.line1().trim() || !this.area().trim() || !this.city().trim() || !/^[1-9]\d{5}$/.test(this.pincode())) return 'address';
    return this.slot() ? null : 'time';
  });
  protected readonly hasWork = computed(() => this.chosen().length > 0);
  private asked = 0;
  private readonly router = inject(Router);
  private readonly prefs = inject(Prefs);

  constructor() {
    super();
    const id = inject(ActivatedRoute).snapshot.queryParams['lead'] as string | undefined;
    if (id) void this.act(async () => this.useLead((await this.office.get<Lead[]>('leads')).find((l) => l.id === id) ?? null));
    effect(() => {
      const orgId = this.orgId();
      const lang = this.prefs.lang();
      if (orgId) untracked(() => void this.start(orgId, lang));
    });
    effect((cleanup) => {
      const q = { ...this.at(), pincode: /^\d{6}$/.test(this.pincode()) ? this.pincode() : undefined, items: this.itemKey(), date: this.date() };
      this.slot.set(null);
      if (!q.items) return;
      const t = setTimeout(() => void this.loadSlots(q), 250);
      cleanup(() => clearTimeout(t));
    });
    effect(() => {
      const slotStart = this.slot();
      this.vendor.set('');
      this.vendors.set([]);
      const place = untracked(this.at);
      const items = untracked(this.itemKey);
      if (slotStart) void this.office.get<Candidate[]>('available-vendors', { ...place, items, slotStart }).then((v) => this.vendors.set(v)).catch(() => undefined);
    });
  }

  private useLead(l: Lead | null): void {
    this.lead.set(l);
    if (l?.name) this.name.set(l.name);
  }

  private async start(orgId: string, lang: string): Promise<void> {
    try {
      const [tree, areas] = await Promise.all([this.office.open<{ subcategories: { services: Service[] }[] }[]>('catalog/tree', { orgId, lang }), this.office.open<{ orgId: string; nameEn: string; lat: number; lng: number }[]>('areas', { lang })]);
      this.catalog.set(tree.flatMap((c) => c.subcategories.flatMap((s) => s.services)));
      const a = areas.find((x) => x.orgId === orgId);
      if (a && !this.city()) {
        this.city.set(a.nameEn);
        this.at.set({ lat: a.lat, lng: a.lng });
      }
      // What the customer had in the cart when they asked for help
      const cart = this.lead()?.context.cart;
      if (cart && !Object.keys(this.qty()).length) {
        const all = this.catalog().flatMap((s) => s.variants);
        this.qty.set(Object.fromEntries(cart.flatMap((c) => { const v = all.find((x) => x.code === c.code); return v ? [[v.id, c.qty]] : []; })));
      }
    } catch (e) {
      this.ui.error(e);
    }
  }

  protected setQty(id: string, n: number): void {
    this.qty.update((q) => ({ ...q, [id]: n }));
  }

  private async loadSlots(q: Record<string, string | number | undefined>): Promise<void> {
    const n = ++this.asked;
    try {
      const r = await this.office.get<{ orgId: string; slots: Slot[] }>('slots', q);
      if (n !== this.asked) return; // the place or work changed meanwhile
      this.away.set(r.orgId === this.orgId() ? (r.slots.some((s) => s.vendors) ? null : 'book.no_time') : 'errors.address_other_branch');
      this.slots.set(r.orgId === this.orgId() ? r.slots : []);
    } catch (e) {
      if (n !== this.asked) return;
      this.slots.set([]);
      const code = this.ui.errorCode(e);
      this.away.set(code === 'forbidden' ? 'errors.address_other_branch' : `errors.${code === 'not_served' ? code : 'generic'}`);
    }
    if (!this.slots().some((s) => s.start === this.slot() && s.vendors)) this.slot.set(null);
  }

  protected book(): void {
    void this.act(async () => {
      let leadId = this.lead()?.id;
      if (!leadId) {
        const l = await this.office.send<Lead>('POST', 'leads', { orgId: this.orgId(), mobile: this.mobile(), name: this.name().trim() || undefined, lang: this.lang(), source: 'PHONE' });
        this.useLead(l); // trying again after an error must not create a second lead
        leadId = l.id;
      }
      const o = await this.office.send<{ id: string }>('POST', `leads/${leadId}/convert`, {
        name: this.name().trim() || undefined,
        address: { line1: this.line1().trim(), area: this.area().trim(), city: this.city().trim(), pincode: this.pincode(), landmark: this.landmark().trim() || undefined, ...{ lat: this.at().lat, lng: this.at().lng } },
        items: this.chosen().map((c) => ({ variantId: c.v.id, qty: c.n })),
        slotStart: this.slot(),
        membershipId: this.vendor() || undefined,
        couponCode: this.coupon() || undefined,
      });
      await this.router.navigate(['/orders', o.id]);
    }, 'book.done');
  }
}
