import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref } from '@ionic/angular';
import { Art, Bar, I18n, Icon, iconFor, look, Speak, Ui } from '@hs/web';
import { Api, Earnings, Job } from '../core/api';
import { Work } from '../core/work';

/** Online switch, then the jobs in the order they must be done. */
@Component({
  imports: [Art, IonContent, RouterLink, IonRouterLinkWithHref, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="i.t('tab.jobs')" />
    <ion-content>
      <div class="wrap wide">
        <section class="top">
          <div class="shot" aria-hidden="true"><hs-art name="electrician" [fill]="true" [now]="true" sizes="(min-width: 640px) 50vw, 100vw" /></div>
          <div class="hi"><h1>{{ work.me()?.name }}</h1>@if (work.me()?.ratingCount) { <span class="star"><hs-icon name="star" [size]="18" />{{ work.me()!.rating.toFixed(1) }}</span> }</div>
        <button type="button" role="switch" class="live row" [class.on]="work.online()" [attr.aria-checked]="work.online()" [disabled]="busy()" (click)="toggle()">
          <span class="lamp" [class.pulse]="work.online()"><hs-icon name="tool" [size]="26" /></span><span class="grow"><b>{{ i.t(work.online() ? 'jobs.on' : 'jobs.off') }}</b><br /><span>{{ i.t(work.online() ? 'jobs.on_sub' : 'jobs.off_sub') }}</span></span><span class="sw"></span>
        </button></section>
        <div class="nums">
          <div><hs-icon name="tool" [size]="22" /><b class="num">{{ work.jobs()?.length ?? 0 }}</b><span>{{ i.t('tab.jobs') }}</span></div>
          <a routerLink="/tabs/money"><hs-icon name="cash" [size]="22" /><b class="num">{{ i.money(sum()?.today?.paise ?? 0) }}</b><span>{{ i.t('money.today') }}</span></a>
          <a routerLink="/tabs/money"><hs-icon name="calendar" [size]="22" /><b class="num">{{ i.money(sum()?.week?.paise ?? 0) }}</b><span>{{ i.t('money.week') }}</span></a>
        </div>
        @for (g of groups(); track g.key) {
          <section class="stack">
            <h2>{{ g.title }}</h2><div class="list">
            @for (j of g.jobs; track j.id) {
              <a class="card row job" [class]="look(j.status).tone" [routerLink]="['/job', j.id]">
                <hs-art [name]="picture(j)" [size]="84" />
                <span class="grow"><b class="when">{{ i.slot(j.slotStart, j.slotEnd) }}</b><br />{{ j.items[0]?.name }}<br /><span class="muted">{{ j.address.area }}</span><br /><span class="tag"><hs-icon [name]="look(j.status).icon" [size]="16" />{{ i.t('status.' + j.status) }}</span></span><b class="num pay">{{ i.money(j.earningsPaise) }}</b>
                <hs-speak [text]="speech(j)" /><hs-icon name="next" [size]="20" />
              </a>
            }</div>
          </section>
        } @empty {
          @if (work.jobs()) { <div class="center stack empty"><hs-art name="tool" [size]="150" /><h2>{{ i.t('jobs.none') }}</h2><p class="muted">{{ i.t(work.online() ? 'jobs.none_on' : 'jobs.none_off') }}</p></div> }
          @else if (failed()) { <button type="button" class="btn light block" (click)="load()">{{ i.t('common.retry') }}</button> }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .wrap { gap: 22px; }
    .top { position: relative; display: grid; gap: 14px; border-radius: 22px; overflow: hidden; background: var(--card); border: 1px solid var(--line); box-shadow: var(--lift); padding: 158px 14px 14px; }
    .shot { position: absolute; inset: 0 0 auto; height: 170px; --at: 50% 30%; }
    .hi { display: flex; align-items: center; justify-content: space-between; gap: 12px; position: relative; padding-top: 14px; } .hi h1 { font-size: 1.55em; } .star { display: flex; align-items: center; gap: 5px; font-weight: 600; color: var(--star); --solid: currentColor; }
    .live { position: relative; width: 100%; border: 1px solid var(--line); border-radius: 16px; padding: 14px; gap: 14px; text-align: left; background: var(--paper); } .live b { font-weight: 700; font-size: 1.1em; } .live .grow { line-height: 1.35; min-width: 0; } .live .grow > span { color: var(--muted); font-size: 0.94em; } .live.on { background: var(--go-soft); border-color: #9bd8bb; }
    .lamp { width: 46px; height: 46px; flex: none; border-radius: 50%; display: grid; place-items: center; background: #dfe4ea; color: var(--muted); } .on .lamp { background: var(--go); color: #fff; } .lamp.pulse::before, .lamp.pulse::after { border-color: var(--go); }
    :host-context(html.voice) .lamp { display: none; }
    .sw { width: 54px; height: 32px; flex: none; border-radius: 16px; background: var(--edge); position: relative; } .sw::after { content: ''; position: absolute; left: 4px; top: 4px; width: 24px; height: 24px; border-radius: 50%; background: #fff; transition: transform 0.15s; } .on .sw { background: var(--go); } .on .sw::after { transform: translateX(22px); }
    .nums { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; } .nums > * { display: grid; gap: 3px; align-content: start; padding: 13px 12px; border-radius: 16px; background: var(--card); border: 1px solid var(--line); box-shadow: var(--lift); color: var(--ink); text-decoration: none; min-width: 0; } .nums hs-icon { color: var(--brinjal); } .nums b { font-family: var(--display); font-size: 1.25em; font-weight: 750; overflow-wrap: anywhere; } .nums span { color: var(--muted); font-size: 0.8em; line-height: 1.3; } :host-context(html.voice) .nums { grid-template-columns: minmax(0, 1fr); } :host-context(html.voice) .nums > * { grid-template-columns: auto auto 1fr; align-items: center; gap: 12px; }
    .list { display: grid; gap: 12px; } .job { color: var(--ink); text-decoration: none; padding: 12px; gap: 14px; align-items: center; } .job .grow { min-width: 0; line-height: 1.4; } .when { font-size: 1.08em; font-weight: 600; } .pay { color: var(--brinjal); }
    .tag { display: inline-flex; align-items: center; gap: 5px; margin-top: 5px; padding: 1px 10px; border-radius: 20px; font-size: 0.86em; font-weight: 600; background: var(--go-soft); color: var(--go); } .work .tag { background: var(--work-soft); color: var(--work); } .wait .tag { background: var(--turmeric-soft); color: #6a4a00; }
    .empty { padding: 26px 0; justify-items: center; }
    @media (max-width: 380px) { .job hs-art, :host-context(html.voice) .job hs-art { display: none; } }
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) {
      hs-bar { display: none; }
      .top { padding: 30px; grid-template-columns: minmax(0, 1fr); padding-right: calc(46% + 30px); min-height: 230px; align-content: center; } .shot { inset: 0 0 0 auto; width: 46%; height: auto; } .hi { padding: 0; justify-content: flex-start; gap: 18px; } .hi h1 { font-size: 2.1em; }
      .nums { gap: 18px; } .nums > * { padding: 20px; } .nums b { font-size: 1.8em; } .list { grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 16px; }
    }
  `,
})
export class JobsPage {
  protected readonly i = inject(I18n);
  protected readonly work = inject(Work);
  protected readonly look = look;
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);
  protected readonly groups = computed(() => {
    const day = (t: string | number) => this.i.date(new Date(t), { year: 'numeric', month: '2-digit', day: '2-digit' });
    const today = day(Date.now());
    const out: { key: string; title: string; jobs: Job[] }[] = [];
    for (const j of this.work.jobs() ?? []) {
      // Work already started always sits on top, whatever its date.
      const key = j.status !== 'ASSIGNED' ? 'now' : day(j.slotStart);
      let g = out.find((x) => x.key === key);
      if (!g) out.push((g = { key, title: key === 'now' ? this.i.t('jobs.now') : key === today ? this.i.t('slot.today') : this.i.date(j.slotStart, { weekday: 'long', day: 'numeric', month: 'long' }), jobs: [] }));
      g.jobs.push(j);
    }
    return out.sort((a, b) => Number(b.key === 'now') - Number(a.key === 'now'));
  });
  /** What was earned today and this week. */
  protected readonly sum = signal<Earnings | null>(null);
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);
  private timer?: ReturnType<typeof setInterval>;

  ionViewWillEnter(): void {
    void this.load();
    this.timer = setInterval(() => void this.load(true), 20000);
  }

  ionViewWillLeave(): void {
    clearInterval(this.timer);
  }

  /** The job carries only the name of its price line; the list of services knows its code. */
  protected picture(j: Job): string {
    for (const s of this.work.servicesOf(j.orgId)) {
      const v = s.variants.find((x) => x.name === j.items[0]?.name);
      if (v) return iconFor(v.code, s.code);
    }
    return 'tool';
  }

  protected speech(j: Job): string {
    return `${this.i.date(j.slotStart, { weekday: 'long', hour: 'numeric' })}. ${j.items[0]?.name}. ${j.address.area}`;
  }

  protected async load(quiet = false): Promise<void> {
    this.failed.set(false);
    try {
      if (!this.work.me()) await this.work.loadMe();
      await this.work.loadJobs();
      void this.api.earnings().then((e) => this.sum.set(e)).catch(() => undefined);
    } catch (e) {
      this.failed.set(true);
      if (!quiet) this.ui.error(e);
    }
  }

  protected async toggle(): Promise<void> {
    this.busy.set(true);
    try {
      await this.work.setOnline(!this.work.online());
      this.ui.show(this.i.t(this.work.online() ? 'jobs.on' : 'jobs.off'));
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
