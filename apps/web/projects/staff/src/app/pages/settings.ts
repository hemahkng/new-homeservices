import { Component, computed, effect, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Page } from '../core/page';

interface Feature { key: string; enabled: boolean; config: Record<string, unknown>; orgEditable: Record<string, { min?: number; max?: number }>; draft: Record<string, unknown>; dirty: boolean }
/** Switches whose behaviour is really in the system today. The rest are listed, but cannot be turned on by mistake. */
const WORKING = ['ASSIGNMENT', 'CASH_PAYMENT', 'GEO_PHOTOS', 'CANCEL_FEE', 'NO_SHOW', 'ORDER_OVERRIDE', 'CALLS', 'CHAT', 'TRAVEL_MODE', 'CART_SPLIT', 'MULTI_DAY', 'COUPONS', 'TDS'];
const HIDDEN = ['sameVendorFirst', 'advancePct', 'allowGallery', 'weights'];

@Component({
  imports: [FormsModule],
  template: `
    <div class="page"><h1>{{ i.t('menu.settings') }}</h1>
      @if (!office.orgId()) { <p class="note">{{ i.t('app.pick_branch') }}</p> } @else {
        <p class="muted">{{ i.t(hq() ? 'set.intro_hq' : 'set.intro_admin') }}</p>
        @for (f of working(); track f.key) {
          <section class="card stack"><div class="row"><div class="grow"><h2>{{ i.t('feat.' + f.key) }}</h2><p class="muted">{{ i.t('feat.' + f.key + '_sub') }}</p></div>
            <button type="button" role="switch" class="sw" [class.on]="f.enabled" [attr.aria-checked]="f.enabled" [attr.aria-label]="i.t('feat.' + f.key)" [disabled]="!hq() || busy() || f.key === 'ASSIGNMENT'" (click)="toggle(f)"></button></div>
            @if (f.enabled && fields(f).length) {
              <div class="grid2">@for (k of fields(f); track k) {
                <label class="field"><span>{{ i.t('cfg.' + k) }}</span>
                  @switch (kind(f, k)) {
                    @case ('mode') { <select [disabled]="!hq()" [ngModel]="f.draft[k]" (ngModelChange)="edit(f, k, $event)">@for (m of ['AUTO', 'BROADCAST', 'MANUAL']; track m) { <option [value]="m">{{ i.t('mode.' + m) }}</option> }</select> }
                    @case ('parts') { <input type="text" inputmode="numeric" [disabled]="!hq()" [ngModel]="$any(f.draft[k]).join(' + ')" [ngModelOptions]="{ updateOn: 'blur' }" (ngModelChange)="edit(f, k, numbers($event))" /> }
                    @case ('weekday') { <select [disabled]="!hq()" [ngModel]="f.draft[k]" (ngModelChange)="edit(f, k, $event)">@for (d of [0, 1, 2, 3, 4, 5, 6]; track d) { <option [ngValue]="d">{{ i.date('2026-01-' + (d + 4 < 10 ? '0' : '') + (d + 4) + 'T06:30:00Z', { weekday: 'long' }) }}</option> }</select> }
                    @case ('times') { <span class="row"><input type="time" [attr.aria-label]="i.t('cfg.nightBlock')" [disabled]="!hq()" [ngModel]="$any(f.draft[k])[0]" (ngModelChange)="edit(f, k, [$event, $any(f.draft[k])[1]])" /> – <input type="time" [attr.aria-label]="i.t('cfg.nightBlock')" [disabled]="!hq()" [ngModel]="$any(f.draft[k])[1]" (ngModelChange)="edit(f, k, [$any(f.draft[k])[0], $event])" /></span> }
                    @case ('bool') { <select [disabled]="!hq()" [ngModel]="f.draft[k]" (ngModelChange)="edit(f, k, $event)"><option [ngValue]="true">{{ i.t('common.yes') }}</option><option [ngValue]="false">{{ i.t('common.no') }}</option></select> }
                    @default { <input type="number" min="0" [disabled]="!hq() && !f.orgEditable[k]" [ngModel]="shown(f, k)" (ngModelChange)="edit(f, k, isMoney(k) ? paise($event) : +$event)" /> }
                  }
                  @if (f.orgEditable[k]; as l) { <span class="muted small">{{ i.t('set.limit', { a: isMoney(k) ? i.money(l.min ?? 0) : (l.min ?? 0), b: isMoney(k) ? i.money(l.max ?? 0) : (l.max ?? 0) }) }}</span> }
                </label> }</div>
              @if (f.dirty) { <button type="button" class="btn" [disabled]="busy()" (click)="save(f)">{{ i.t('common.save') }}</button> }
            }</section>
        }
        @if (later().length) { <section class="card stack"><h2>{{ i.t('set.later') }}</h2><p class="muted">{{ i.t('set.later_sub') }}</p><div class="tabs">@for (f of later(); track f.key) { <span class="pill">{{ i.t('feat.' + f.key) }}</span> }</div></section> }
      }
    </div>
  `,
  styles: `.page { max-width: 900px; } .btn { justify-self: start; } .sw { flex: none; width: 54px; height: 32px; border-radius: 16px; border: 0; background: var(--edge); position: relative; } .sw:disabled { opacity: 0.55; } .sw::after { content: ''; position: absolute; left: 4px; top: 4px; width: 24px; height: 24px; border-radius: 50%; background: #fff; transition: transform 0.15s; } .sw.on { background: var(--go); } .sw.on::after { transform: translateX(22px); }`,
})
export class SettingsPage extends Page {
  protected readonly list = signal<Feature[]>([]);
  protected readonly hq = computed(() => this.office.isHq() && this.office.can('feature.edit'));
  protected readonly working = computed(() => WORKING.map((k) => this.list().find((f) => f.key === k)).filter((f): f is Feature => !!f));
  protected readonly later = computed(() => this.list().filter((f) => !WORKING.includes(f.key)));
  constructor() {
    super();
    effect(() => {
      const orgId = this.office.orgId();
      if (orgId) void this.act(async () => this.list.set((await this.office.get<Feature[]>('features', { orgId })).map((f) => this.fresh(f))));
    });
  }
  private fresh(f: Feature): Feature {
    return { ...f, draft: { ...f.config }, dirty: false };
  }
  protected fields(f: Feature): string[] {
    return Object.keys(f.config).filter((k) => !HIDDEN.includes(k) && (typeof f.config[k] !== 'object' || k === 'nightBlock' || k === 'milestones'));
  }
  protected kind(f: Feature, k: string): string {
    return k === 'milestones' ? 'parts' : k === 'weeklyOff' ? 'weekday' : k === 'nightBlock' ? 'times' : k === 'mode' ? 'mode' : typeof f.config[k] === 'boolean' ? 'bool' : 'num';
  }
  protected numbers(text: string): number[] {
    return (text.match(/\d+/g) ?? []).map(Number);
  }
  protected isMoney(k: string): boolean {
    return /Paise/.test(k);
  }
  protected shown(f: Feature, k: string): number {
    const v = f.draft[k] as number;
    return this.isMoney(k) ? v / 100 : v;
  }
  protected edit(f: Feature, k: string, v: unknown): void {
    this.put({ ...f, draft: { ...f.draft, [k]: v }, dirty: true });
  }
  protected toggle(f: Feature): void {
    void this.act(async () => this.put(this.fresh(await this.send(f.key, { enabled: !f.enabled }))), 'common.saved');
  }
  protected save(f: Feature): void {
    const config = Object.fromEntries(Object.entries(f.draft).filter(([k, v]) => v !== f.config[k]));
    void this.act(async () => this.put(this.fresh(await this.send(f.key, { config }))), 'common.saved');
  }
  private send(key: string, body: object): Promise<Feature> {
    return this.office.send<Feature>('PUT', `features/${key}`, { orgId: this.office.orgId(), ...body });
  }
  private put(f: Feature): void {
    this.list.update((l) => l.map((x) => (x.key === f.key ? f : x)));
  }
}
