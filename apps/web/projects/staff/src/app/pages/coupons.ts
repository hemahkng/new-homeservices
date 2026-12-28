import { Component, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Page } from '../core/page';
import { Dialog } from '../shared/bits';

interface Coupon { id: string; orgId: string | null; org: string | null; code: string; kind: 'PERCENT' | 'FLAT'; value: number; maxPaise: number | null; minOrderPaise: number; fromTs: string; toTs: string; totalUses: number | null; usesPerCustomer: number; firstOrderOnly: boolean; active: boolean; over: boolean; used: number; givenPaise: number }
const day = (n: number) => new Date(Date.now() + n * 86400000 + 330 * 60000).toISOString().slice(0, 10);
const fresh = () => ({ code: '', kind: 'FLAT' as 'FLAT' | 'PERCENT', value: 50, max: 100, min: 0, from: day(0), to: day(30), total: null as number | null, each: 1, first: false });

/** Offer codes: who may use them, what they gave away so far, and a stop button. */
@Component({
  imports: [FormsModule, Dialog],
  template: `
    <div class="page"><div class="head"><h1>{{ i.t('menu.coupons') }}</h1><button type="button" class="btn" (click)="open()">{{ i.t('coupon.new') }}</button></div>
      <p class="muted">{{ i.t('coupon.intro') }}</p>
      <div class="tbl"><table><thead><tr><th>{{ i.t('coupon.code') }}</th><th>{{ i.t('coupon.gives') }}</th><th>{{ i.t('app.branch') }}</th><th>{{ i.t('coupon.days') }}</th><th class="num">{{ i.t('coupon.used') }}</th><th class="num">{{ i.t('coupon.given') }}</th><th></th></tr></thead><tbody>
        @for (c of list(); track c.id) { <tr [class.off]="!c.active || c.over"><td><b class="mono">{{ c.code }}</b>@if (c.firstOrderOnly) { <br /><span class="small muted">{{ i.t('coupon.first') }}</span> }</td>
          <td>{{ c.kind === 'FLAT' ? i.money(c.value) : i.t('coupon.pct', { n: c.value, p: i.money(c.maxPaise ?? 0) }) }}@if (c.minOrderPaise) { <br /><span class="small muted">{{ i.t('coupon.from_amount', { p: i.money(c.minOrderPaise) }) }}</span> }</td>
          <td>{{ c.org ?? i.t('app.all') }}</td><td>{{ when(c.fromTs) }} – {{ when(last(c.toTs)) }}</td><td class="num">{{ c.used }}@if (c.totalUses) { / {{ c.totalUses }} }</td><td class="num">{{ i.money(c.givenPaise) }}</td>
          <td class="end">@if (c.over) { <span class="pill">{{ i.t('coupon.over') }}</span> } @else if (mine(c)) { <button type="button" class="btn" [class.danger]="c.active" [class.light]="!c.active" [disabled]="busy()" (click)="active(c)">{{ i.t(c.active ? 'coupon.stop' : 'coupon.start') }}</button> } @else { <span class="pill" [class.go]="c.active">{{ i.t(c.active ? 'coupon.on' : 'coupon.stopped') }}</span> }</td></tr> }
      </tbody></table>@if (list() && !list()!.length) { <p class="none">{{ i.t('coupon.none') }}</p> }</div>
      <of-dialog [open]="adding()" [title]="i.t('coupon.new')" (closed)="adding.set(false)">
        <form class="stack" (ngSubmit)="create()">
          <p class="note">{{ i.t(office.orgId() ? 'coupon.for_one' : 'coupon.for_all', { b: office.org()?.name ?? '' }) }}</p>
          <div class="grid2">
            <label class="field"><span>{{ i.t('coupon.code') }}</span><input name="c" maxlength="15" autocomplete="off" placeholder="WELCOME50" [ngModel]="f().code" (ngModelChange)="set({ code: $event.toUpperCase().trim() })" /></label>
            <label class="field"><span>{{ i.t('coupon.kind') }}</span><select name="k" [ngModel]="f().kind" (ngModelChange)="set({ kind: $event, value: $event === 'FLAT' ? 50 : 10 })"><option value="FLAT">{{ i.t('coupon.flat') }}</option><option value="PERCENT">{{ i.t('coupon.percent') }}</option></select></label>
            <label class="field"><span>{{ i.t(f().kind === 'FLAT' ? 'coupon.rupees' : 'coupon.percent_n') }}</span><input type="number" min="1" name="v" [ngModel]="f().value" (ngModelChange)="set({ value: +$event })" /></label>
            @if (f().kind === 'PERCENT') { <label class="field"><span>{{ i.t('coupon.max') }}</span><input type="number" min="1" name="m" [ngModel]="f().max" (ngModelChange)="set({ max: +$event })" /></label> }
            <label class="field"><span>{{ i.t('coupon.min') }}</span><input type="number" min="0" name="mi" [ngModel]="f().min" (ngModelChange)="set({ min: +$event })" /></label>
            <label class="field"><span>{{ i.t('coupon.from') }}</span><input type="date" name="fr" [ngModel]="f().from" (ngModelChange)="set({ from: $event })" /></label>
            <label class="field"><span>{{ i.t('coupon.to') }}</span><input type="date" name="to" [ngModel]="f().to" (ngModelChange)="set({ to: $event })" /></label>
            <label class="field"><span>{{ i.t('coupon.each') }}</span><input type="number" min="1" max="100" name="e" [ngModel]="f().each" (ngModelChange)="set({ each: +$event })" /></label>
            <label class="field"><span>{{ i.t('coupon.total') }}</span><input type="number" min="1" name="t" [ngModel]="f().total" (ngModelChange)="set({ total: $event ? +$event : null })" /></label>
          </div>
          <label class="row"><input type="checkbox" class="tick" name="fi" [ngModel]="f().first" (ngModelChange)="set({ first: $event })" />{{ i.t('coupon.first') }}</label>
          <div class="row"><button type="button" class="btn quiet" (click)="adding.set(false)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || !ready()">{{ i.t('coupon.make') }}</button></div></form>
      </of-dialog>
    </div>
  `,
  styles: `.off td:not(.end) { opacity: 0.55; } .tick { width: 20px; height: 20px; }`,
})
export class CouponsPage extends Page {
  protected readonly list = signal<Coupon[] | null>(null);
  protected readonly adding = signal(false);
  protected readonly f = signal(fresh());
  protected readonly ready = computed(() => {
    const f = this.f();
    return /^[A-Z0-9]{4,15}$/.test(f.code) && f.value >= 1 && (f.kind === 'FLAT' || (f.value <= 100 && f.max >= 1)) && f.min >= 0 && !!f.from && f.to >= f.from && f.each >= 1;
  });
  constructor() {
    super();
    void this.act(() => this.load());
  }
  private async load(): Promise<void> {
    this.list.set(await this.office.get<Coupon[]>('coupons', { orgId: this.office.orgId() }));
  }
  protected mine(c: Coupon): boolean {
    return this.office.isHq() ? this.office.can('catalog.manage') : !!c.orgId;
  }
  protected last(to: string): string {
    return new Date(new Date(to).getTime() - 1000).toISOString();
  }
  protected open(): void {
    this.f.set(fresh());
    this.adding.set(true);
  }
  protected set(p: Partial<ReturnType<typeof fresh>>): void {
    this.f.update((f) => ({ ...f, ...p }));
  }
  protected create(): void {
    void this.act(async () => {
      const f = this.f();
      await this.office.send('POST', 'coupons', {
        orgId: this.office.orgId() ?? undefined, code: f.code, kind: f.kind, value: f.kind === 'FLAT' ? this.paise(f.value) : Math.round(f.value), maxPaise: f.kind === 'PERCENT' ? this.paise(f.max) : undefined,
        minOrderPaise: this.paise(f.min), from: f.from, to: f.to, totalUses: f.total ?? undefined, usesPerCustomer: f.each, firstOrderOnly: f.first,
      });
      this.adding.set(false);
      await this.load();
    }, 'coupon.made');
  }
  protected active(c: Coupon): void {
    void this.act(async () => {
      await this.office.send('POST', `coupons/${c.id}/active`, { active: !c.active });
      await this.load();
    }, 'common.saved');
  }
}
