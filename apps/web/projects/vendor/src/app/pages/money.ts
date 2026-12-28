import { Component, computed, inject, signal } from '@angular/core';
import { IonContent } from '@ionic/angular';
import { Bar, I18n, Speak, Ui, Voice } from '@hs/web';
import { Api, Earnings } from '../core/api';

@Component({
  imports: [IonContent, Bar, Speak],
  template: `
    <hs-bar [title]="i.t('tab.money')" />
    <ion-content>
      <div class="wrap wide">
        @if (e(); as e) {
          <section class="today hero-band"><div class="row"><span class="grow">{{ i.t('money.today') }}</span><hs-speak [text]="i.t('money.today') + ', ' + i.t('say.rupees', { n: e.today.paise / 100 })" /></div><b class="num">{{ i.money(e.today.paise) }}</b><span class="soft">{{ i.t('money.jobs', { n: e.today.jobs }) }}</span>
            @if (days(); as d) { <div class="bars" role="img" [attr.aria-label]="i.t('money.days')">@for (x of d; track x.key; let last = $last) { <div class="bar" [class.on]="last" [title]="x.name + ': ' + i.money(x.paise)"><span class="val">{{ x.paise ? i.money(roundup(x.paise)) : '' }}</span><i [style.height.%]="x.part"></i><span class="d">{{ x.name }}</span></div> }</div><span class="soft small">{{ i.t('money.days') }}</span> }</section>
          <div class="two">
            <section class="card center"><span class="muted">{{ i.t('money.week') }}</span><br /><b class="num mid">{{ i.money(e.week.paise) }}</b></section>
            <section class="card center"><span class="muted">{{ i.t('money.month') }}</span><br /><b class="num mid">{{ i.money(e.month.paise) }}</b></section>
          </div>
          @for (e of sides(); track e.name) { <section class="card stack">@if (e.name) { <h2>{{ e.name }}</h2> }
            <div class="row"><span class="grow">{{ i.t('money.earned') }}</span><b class="num">{{ i.money(e.earnedPaise) }}</b></div>
            <div class="row"><span class="grow">{{ i.t('money.cash') }}</span><b class="num">{{ e.cashHeldPaise ? '−' : '' }}{{ i.money(e.cashHeldPaise) }}</b></div>
            <div class="row bal" [class.owe]="e.balancePaise < 0"><b class="grow">{{ i.t(e.balancePaise < 0 ? 'money.you_owe' : 'money.you_get') }}</b><hs-speak [text]="i.t(e.balancePaise < 0 ? 'money.you_owe' : 'money.you_get') + ', ' + i.t('say.rupees', { n: abs(e.balancePaise) / 100 })" /><b class="num mid">{{ i.money(abs(e.balancePaise)) }}</b></div>
          </section> }
          @if (e.transfers.length) {
            <section class="stack"><h2>{{ i.t('money.moved') }}</h2><div class="card pad0">
              @for (x of e.transfers; track x.id) { <div class="row item"><span class="grow"><b>{{ i.t(x.direction === 'OUT' ? 'money.got' : 'money.gave') }}</b><br /><span class="small muted">{{ i.date(x.paidOn + 'T06:30:00Z', { day: 'numeric', month: 'short' }) }} · {{ i.t('pay.' + x.method) }} {{ x.reference }}@if (x.branch) { · {{ x.branch }} }</span></span><hs-speak [text]="i.t(x.direction === 'OUT' ? 'money.got' : 'money.gave') + ', ' + i.t('say.rupees', { n: x.amountPaise / 100 })" /><b class="num">{{ i.money(x.amountPaise) }}</b></div> }
            </div></section>
          }
          @if (e.fees.length) {
            <section class="stack"><h2>{{ i.t('money.fees') }}</h2><div class="card pad0">
              @for (x of e.fees; track x.orderId) { <div class="row item"><span class="grow"><b>{{ x.area }}</b><br /><span class="small muted">{{ i.date(x.at, { day: 'numeric', month: 'short' }) }}</span></span><b class="num">{{ i.money(x.paise) }}</b></div> }
            </div></section>
          }
          @if (e.jobs.length) {
            <section class="stack"><h2>{{ i.t('money.list') }}</h2><div class="card pad0">
              @for (x of e.jobs; track x.orderId) { <div class="row item"><span class="grow"><b>{{ x.area }}</b><br /><span class="small muted">{{ i.date(x.at, { day: 'numeric', month: 'short' }) }}@if (x.branch) { · {{ x.branch }} } · {{ i.t('money.split', { a: i.money(x.totalPaise), b: i.money(x.commissionPaise) }) }}</span></span><b class="num">{{ i.money(x.earnedPaise) }}</b></div> }
            </div></section>
          } @else { <p class="muted center">{{ i.t('money.none') }}</p> }
        }
      </div>
    </ion-content>
  `,
  styles: `
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) { hs-bar { display: none; } .wrap { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; } .wrap > * { min-width: 0; } .wrap > .today { grid-row: span 3; } }
    .today { border-radius: 26px; padding: 22px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; box-shadow: 0 30px 50px -30px var(--brinjal-deep); } .today .grow, .today .soft { min-width: 0; } .today > b { overflow-wrap: anywhere; font-family: var(--display); font-size: 3.4em; font-weight: 800; line-height: 1.1; } .soft { color: rgb(255 255 255 / 0.78); }
    @media (max-width: 380px) { .bars { gap: 4px !important; } .d { font-size: 10px; } } .bars { display: flex; align-items: stretch; gap: 8px; height: 150px; margin-top: 14px; } .bar { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 5px; font-size: 12px; } .bar i { width: 100%; max-width: 34px; min-height: 3px; border-radius: 6px 6px 0 0; background: rgb(255 255 255 / 0.32); transition: height 0.6s cubic-bezier(0.2, 0.8, 0.2, 1); } .bar.on i { background: #34d399; } .val { font-size: 11px; white-space: nowrap; } .d { opacity: 0.8; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .mid { font-size: 1.4em; } .item { padding: 13px 16px; }
    .bal { border-top: 1px solid var(--line); padding-top: 12px; color: var(--go); } .bal.owe { color: var(--bad); }
  `,
})
export class MoneyPage {
  protected readonly i = inject(I18n);
  protected readonly e = signal<Earnings | null>(null);
  /** One balance, or one per branch: what one branch owes is not set off against another. */
  protected readonly sides = computed(() => {
    const e = this.e()!;
    const open = e.branches.filter((b, n) => n === 0 || b.earnedPaise || b.cashHeldPaise);
    return open.length > 1 ? open : [{ ...(open[0] ?? e), name: '' }];
  });
  protected readonly abs = Math.abs;
  protected readonly roundup = (p: number) => Math.round(p / 100) * 100;
  /** Earnings per day for a week. Null when the list the server sends does not reach back far enough to be right. */
  protected readonly days = computed(() => {
    const e = this.e();
    if (!e?.jobs.length) return null;
    const key = (t: string | number) => new Date(new Date(t).getTime() + 330 * 60000).toISOString().slice(0, 10);
    const list = Array.from({ length: 7 }, (_, n) => Date.now() - (6 - n) * 86400000).map((t) => ({ key: key(t), name: this.i.date(new Date(t), { weekday: 'short' }), paise: 0, part: 0 }));
    if (e.jobs.length >= 30 && key(e.jobs[e.jobs.length - 1].at) >= list[0].key) return null;
    for (const x of [...e.jobs.map((j) => ({ at: j.at, p: j.earnedPaise })), ...e.fees.map((f) => ({ at: f.at, p: f.paise }))]) {
      const d = list.find((l) => l.key === key(x.at));
      if (d) d.paise += x.p;
    }
    const most = Math.max(...list.map((l) => l.paise), 1);
    for (const l of list) l.part = Math.max(0, (l.paise / most) * 68);
    return list;
  });
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);

  async ionViewWillEnter(): Promise<void> {
    try {
      const e = await this.api.earnings();
      this.e.set(e);
      this.voice.prompt(`${this.i.t('money.today')}, ${this.i.t('say.rupees', { n: e.today.paise / 100 })}`);
    } catch (err) {
      this.ui.error(err);
    }
  }
}
