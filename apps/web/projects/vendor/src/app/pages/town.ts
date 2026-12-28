import { Component, computed, inject, signal } from '@angular/core';
import { IonContent } from '@ionic/angular';
import { Bar, I18n, Icon, Prefs, Speak, Ui, Voice } from '@hs/web';
import { Api, Area, Move, VendorMe } from '../core/api';
import { Work } from '../core/work';

/** Work in another town: for some days, or move there for good. The other branch says yes. */
@Component({
  imports: [IonContent, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="i.t('town.title')" back="/tabs/me" />
    <ion-content><div class="wrap">
      @if (work.me()?.move; as m) {
        <section class="card stack" [class.no]="m.status === 'REJECTED'" [class.ok]="m.status === 'APPROVED'">
          <div class="row"><hs-icon [name]="m.status === 'REQUESTED' ? 'clock' : m.status === 'APPROVED' ? 'check' : 'cross'" [size]="28" /><div class="grow"><h1>{{ named(m) }}</h1><b>{{ i.t('town.' + m.status) }}</b></div><hs-speak [text]="named(m) + '. ' + i.t('town.' + m.status)" /></div>
          @if (m.from && m.to) { <p>{{ day(m.from) }} – {{ last(m.to) }}</p> } @else { <p>{{ i.t('town.good') }}</p> }
          @if (m.reason) { <p class="note bad">{{ m.reason }}</p> }
          @if (m.status !== 'REJECTED') { <button type="button" class="btn danger" [disabled]="busy()" (click)="stop(m.id)">{{ i.t(m.status === 'REQUESTED' ? 'town.back' : 'town.end') }}</button> }
        </section>
      }
      @if (work.me() && (!work.me()!.move || work.me()!.move!.status === 'REJECTED')) {
        <div class="two">
          <button type="button" class="big" [class.on]="kind() === 'TRAVEL'" [attr.aria-pressed]="kind() === 'TRAVEL'" (click)="pick('TRAVEL')"><hs-icon name="truck" [size]="28" /><b>{{ i.t('town.days') }}</b></button>
          <button type="button" class="big" [class.on]="kind() === 'TRANSFER'" [attr.aria-pressed]="kind() === 'TRANSFER'" (click)="pick('TRANSFER')"><hs-icon name="home" [size]="28" /><b>{{ i.t('town.good') }}</b></button>
        </div>
        @if (kind(); as k) {
          <div class="row"><p class="grow muted">{{ i.t(k === 'TRAVEL' ? 'town.days_sub' : 'town.good_sub') }}</p><hs-speak [text]="i.t(k === 'TRAVEL' ? 'town.days_sub' : 'town.good_sub')" /></div>
          <h2>{{ i.t('town.which') }}</h2>
          <div class="chips">@for (a of areas(); track a.zoneId) { <button type="button" [class.on]="town()?.zoneId === a.zoneId" [attr.aria-pressed]="town()?.zoneId === a.zoneId" (click)="town.set(a)">{{ a.name }}</button> }</div>
          @if (k === 'TRAVEL') {
            <h2>{{ i.t('town.from') }}</h2>
            <div class="chips">@for (d of starts; track d; let n = $index) { <button type="button" [class.on]="from() === d" [attr.aria-pressed]="from() === d" (click)="from.set(d)">{{ n === 0 ? i.t('slot.today') : i.date(d + 'T06:30:00Z', { weekday: 'short', day: 'numeric' }) }}</button> }</div>
            <h2>{{ i.t('town.how_long') }}</h2>
            <div class="chips">@for (n of lengths; track n) { <button type="button" [class.on]="days() === n" [attr.aria-pressed]="days() === n" (click)="days.set(n)">{{ i.t('town.n_days', { n }) }}</button> }</div>
            <button type="button" role="switch" class="card row tgl" [attr.aria-checked]="homeToo()" (click)="homeToo.set(!homeToo())"><hs-icon name="home" [size]="26" /><b class="grow">{{ i.t('town.home_too') }}</b><span class="sw" [class.on]="homeToo()"></span></button>
          }
          <button type="button" class="btn sun block" [disabled]="busy() || !town()" (click)="send()">{{ i.t('town.send') }}</button>
        }
      }
    </div></ion-content>
  `,
  styles: `
    .wrap { max-width: 560px; } hs-icon { color: var(--brinjal); } .ok { border: 2px solid var(--go); } .no { border: 2px solid var(--bad); }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .big { min-height: 132px; padding: 12px; display: grid; justify-items: center; align-content: center; gap: 8px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); } .big.on { border-color: var(--brinjal); background: var(--brinjal-soft); }
    .chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(98px, 1fr)); gap: 10px; } .chips button { min-height: 56px; border-radius: 12px; border: 1px solid var(--line); background: var(--card); font-weight: 600; } .chips .on { border-color: var(--brinjal); background: var(--brinjal); color: #fff; }
    .tgl { width: 100%; text-align: left; } .sw { flex: none; width: 54px; height: 32px; border-radius: 16px; background: var(--edge); position: relative; } .sw::after { content: ''; position: absolute; left: 4px; top: 4px; width: 24px; height: 24px; border-radius: 50%; background: #fff; transition: transform 0.15s; } .sw.on { background: var(--go); } .sw.on::after { transform: translateX(22px); }
  `,
})
export class TownPage {
  protected readonly i = inject(I18n);
  protected readonly work = inject(Work);
  protected readonly busy = signal(false);
  protected readonly kind = signal<'TRAVEL' | 'TRANSFER' | null>(null);
  protected readonly all = signal<Area[]>([]);
  protected readonly areas = computed(() => this.all().filter((a) => a.orgId !== this.work.me()?.membership?.orgId));
  protected readonly town = signal<Area | null>(null);
  protected readonly starts = Array.from({ length: 8 }, (_, n) => new Date(Date.now() + (n * 1440 + 330) * 60000).toISOString().slice(0, 10));
  protected readonly from = signal(this.starts[0]);
  protected readonly lengths = [1, 2, 3, 4, 5, 7];
  protected readonly days = signal(2);
  protected readonly homeToo = signal(false);
  private readonly api = inject(Api);
  private readonly prefs = inject(Prefs);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);

  async ionViewWillEnter(): Promise<void> {
    await this.run(async () => {
      await this.work.loadMe();
      this.all.set(await this.api.areas(this.prefs.lang()));
    });
  }

  protected pick(k: 'TRAVEL' | 'TRANSFER'): void {
    this.kind.set(k);
    this.voice.prompt(this.i.t(k === 'TRAVEL' ? 'town.days_sub' : 'town.good_sub'));
  }
  /** The town in the vendor's own language. */
  protected named(m: Move): string {
    return this.all().find((a) => a.orgId === m.orgId)?.name ?? m.org;
  }
  protected day(at: string): string {
    return this.i.date(at, { weekday: 'short', day: 'numeric', month: 'long' });
  }
  /** The end is midnight after the last day. */
  protected last(at: string): string {
    return this.day(new Date(new Date(at).getTime() - 1).toISOString());
  }

  protected send(): void {
    const t = this.town()!;
    const travel = this.kind() === 'TRAVEL';
    // The vendor is usually not there yet, so the middle of the town is the starting point
    void this.change(() => this.api.move({ kind: this.kind()!, orgId: t.orgId, baseLat: t.lat, baseLng: t.lng, radiusKm: 15, ...(travel && { from: this.from(), days: this.days(), homeToo: this.homeToo() }) }), 'town.sent');
  }
  protected stop(id: string): void {
    void this.change(() => this.api.stopMove(id), 'cal.saved');
  }

  private change(fn: () => Promise<VendorMe>, done: string): Promise<void> {
    return this.run(async () => {
      const me = await fn();
      this.work.me.set(me);
      this.kind.set(null);
      this.ui.show(this.i.t(me.move?.status === 'APPROVED' ? 'town.APPROVED' : done));
    });
  }
  private async run(fn: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.ui.begin();
    this.busy.set(true);
    try {
      await fn();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
