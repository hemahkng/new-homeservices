import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, NavController } from '@ionic/angular';
import { Bar, I18n, Icon, locate, Prefs, Session, Speak, Ui, Voice, prepare, takePhoto } from '@hs/web';
import { Api, Area, Category, DocType } from '../core/api';
import { Work } from '../core/work';
import { ServicesPicker } from '../shared/services-picker';

type Step = 'about' | 'skills' | 'place' | 'papers' | 'payout' | 'terms' | 'waiting';
const PAPERS: { type: DocType; icon: string }[] = [
  { type: 'SELFIE', icon: 'user' },
  { type: 'AADHAAR', icon: 'list' },
  { type: 'PAN', icon: 'list' },
  { type: 'ADDRESS', icon: 'home' },
];

/** Registration, one question per screen. Leaving and coming back continues at what is still missing. */
@Component({
  imports: [IonContent, FormsModule, Bar, Icon, Speak, ServicesPicker],
  template: `
    <hs-bar [title]="i.t('join.title')" />
    <ion-content>
      <div class="wrap">
        @if (step(); as s) {
          @if (s !== 'waiting') { <div class="prog" role="progressbar" [attr.aria-valuenow]="n()" aria-valuemin="1" aria-valuemax="6">@for (k of [1, 2, 3, 4, 5, 6]; track k) { <i [class.on]="k <= n()"></i> }</div> }
          <div class="row"><h1 class="grow">{{ i.t('join.' + s) }}</h1><hs-speak [text]="i.t('join.' + s)" /></div>
        }
        @switch (step()) {
          @case ('about') {
            <label class="field"><span>{{ i.t('login.name') }}</span><input name="name" autocomplete="name" maxlength="80" [(ngModel)]="name" /></label>
            <h2>{{ i.t('join.town') }}</h2>
            <div class="towns">@for (a of areas(); track a.zoneId) { <button type="button" [class.on]="town()?.zoneId === a.zoneId" [attr.aria-pressed]="town()?.zoneId === a.zoneId" (click)="town.set(a)">{{ a.name }}</button> }</div>
            <button type="button" class="btn block" [disabled]="name().trim().length < 2 || !town()" (click)="toSkills()">{{ i.t('common.next') }}</button>
          }
          @case ('skills') {
            <hs-services-picker [catalog]="catalog()" [(picked)]="picked" />
            <button type="button" class="btn block" [disabled]="!picked().length" (click)="go('place')">{{ i.t('common.next') }}</button>
          }
          @case ('place') {
            <button type="button" class="btn block" [class.light]="spot()" [disabled]="busy()" (click)="here()"><hs-icon [name]="spot() ? 'check' : 'locate'" [size]="22" />{{ i.t(spot() ? 'join.spot_ok' : 'join.spot') }}</button>
            <h2>{{ i.t('join.radius') }}</h2>
            <div class="towns">@for (k of [5, 10, 15, 25]; track k) { <button type="button" [class.on]="radius() === k" [attr.aria-pressed]="radius() === k" (click)="radius.set(k)">{{ k }} km</button> }</div>
            <button type="button" class="btn block" [disabled]="busy()" (click)="register()">{{ i.t('common.next') }}</button>
          }
          @case ('papers') {
            @for (p of papers; track p.type) {
              @let d = doc(p.type);
              <div class="card stack" [class.ok]="d && d.status !== 'REJECTED'" [class.no]="d?.status === 'REJECTED'">
                <div class="row"><hs-icon [name]="d && d.status !== 'REJECTED' ? 'check' : p.icon" [size]="42" /><div class="grow"><h3>{{ i.t('doc.' + p.type) }}</h3><span class="small muted">{{ i.t('doc.' + p.type + '_sub') }}</span></div><hs-speak [text]="i.t('doc.' + p.type) + '. ' + i.t('doc.' + p.type + '_sub')" /></div>
                @if (d?.status === 'REJECTED') { <p class="note bad">{{ i.t('doc.again') }}: {{ d?.rejectReason }}</p> }
                @if (p.type === 'AADHAAR') { <label class="field"><span>{{ i.t('doc.last4') }}</span><input name="last4" inputmode="numeric" maxlength="4" [(ngModel)]="last4" /></label> }
                <button type="button" class="btn" [class.light]="d && d.status !== 'REJECTED'" [disabled]="busy() || (p.type === 'AADHAAR' && last4().length !== 4)" (click)="shoot(p.type)">{{ i.t(d ? 'doc.retake' : 'doc.take') }}</button>
              </div>
            }
            <button type="button" class="btn block" [disabled]="!papersDone()" (click)="go(hasPayout() ? 'terms' : 'payout')">{{ i.t('common.next') }}</button>
          }
          @case ('payout') {
            <div class="towns two">@for (k of kinds; track k) { <button type="button" [class.on]="kind() === k" [attr.aria-pressed]="kind() === k" (click)="kind.set(k)">{{ i.t('pay.' + k) }}</button> }</div>
            <form class="stack" (ngSubmit)="savePayout()">
              <label class="field"><span>{{ i.t('pay.holder') }}</span><input name="holder" maxlength="80" [(ngModel)]="holder" /></label>
              @if (kind() === 'UPI') {
                <label class="field"><span>{{ i.t('pay.upi_id') }}</span><input name="upi" autocapitalize="none" autocomplete="off" placeholder="name@bank" maxlength="60" [(ngModel)]="account" /></label>
              } @else {
                <label class="field"><span>{{ i.t('pay.account') }}</span><input name="account" inputmode="numeric" autocomplete="off" maxlength="18" [(ngModel)]="account" /></label>
                <label class="field"><span>IFSC</span><input name="ifsc" autocapitalize="characters" autocomplete="off" maxlength="11" [ngModel]="ifsc()" (ngModelChange)="ifsc.set($event.toUpperCase())" /></label>
              }
              <button class="btn block" [disabled]="busy() || !account().trim() || holder().trim().length < 2">{{ i.t('common.next') }}</button>
            </form>
          }
          @case ('terms') {
            <ul class="card terms">@for (k of [1, 2, 3, 4, 5, 6]; track k) { <li><hs-icon name="check" [size]="24" /><span class="grow">{{ i.t('terms.' + k) }}</span><hs-speak [text]="i.t('terms.' + k)" /></li> }</ul>
            <button type="button" role="checkbox" class="agree row" [attr.aria-checked]="agreed()" (click)="agreed.set(!agreed())"><span class="box">@if (agreed()) { <hs-icon name="check" [size]="24" /> }</span><b class="grow">{{ i.t('terms.agree') }}</b></button>
            <button type="button" class="btn sun block" [disabled]="busy() || !agreed()" (click)="submit()">{{ i.t('join.send') }}</button>
          }
          @case ('waiting') {
            <div class="center stack"><span class="art"><hs-icon name="clock" [size]="40" /></span><p>{{ i.t('join.waiting_sub') }}</p>
              <button type="button" class="btn light" [disabled]="busy()" (click)="refresh(true)">{{ i.t('join.check') }}</button></div>
          }
        }
        @if (step()) { <button type="button" class="btn quiet" (click)="logout()">{{ i.t('account.logout') }}</button> }
        @else if (failed()) { <button type="button" class="btn light block" (click)="refresh()">{{ i.t('common.retry') }}</button> }
      </div>
    </ion-content>
  `,
  styles: `
    .wrap { max-width: 560px; } .prog { display: flex; gap: 6px; } .prog i { flex: 1; height: 7px; border-radius: 4px; background: var(--line); } .prog .on { background: var(--go); }
    .towns { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; } .two { grid-template-columns: 1fr 1fr; }
    .towns button { min-height: 60px; border-radius: 12px; border: 1px solid var(--line); background: var(--card); font-weight: 600; } .towns .on { border-color: var(--brinjal); background: var(--brinjal); color: #fff; }
    .card hs-icon, .art { color: var(--brinjal); } .card.ok { border: 2px solid var(--go); } .card.ok > .row > hs-icon { color: var(--go); } .card.no { border: 2px solid var(--bad); }
    .terms { list-style: none; margin: 0; display: grid; gap: 14px; } .terms li { display: flex; gap: 12px; align-items: flex-start; } .terms hs-icon { color: var(--go); }
    .agree { background: none; border: 0; text-align: left; min-height: 60px; } .box { width: 38px; height: 38px; border-radius: 10px; border: 2px solid var(--brinjal); background: #fff; display: grid; place-items: center; color: var(--go); }
  `,
})
export class JoinPage {
  protected readonly i = inject(I18n);
  protected readonly papers = PAPERS;
  protected readonly kinds = ['UPI', 'BANK'] as const;
  private readonly content = viewChild(IonContent);
  protected readonly step = signal<Step | null>(null);
  protected readonly n = computed(() => ['about', 'skills', 'place', 'papers', 'payout', 'terms'].indexOf(this.step() ?? '') + 1);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);
  protected readonly areas = signal<Area[]>([]);
  protected readonly catalog = signal<Category[]>([]);
  protected readonly name = signal('');
  protected readonly town = signal<Area | null>(null);
  protected readonly picked = signal<string[]>([]);
  protected readonly spot = signal<{ lat: number; lng: number } | null>(null);
  protected readonly radius = signal(10);
  protected readonly last4 = signal('');
  protected readonly kind = signal<'UPI' | 'BANK'>('UPI');
  protected readonly holder = signal('');
  protected readonly account = signal('');
  protected readonly ifsc = signal('');
  protected readonly agreed = signal(false);
  protected readonly papersDone = computed(() => PAPERS.every((p) => this.work.me()?.documents.some((d) => d.type === p.type && d.status !== 'REJECTED')));
  protected readonly hasPayout = computed(() => !!this.work.me()?.payout);
  private readonly work = inject(Work);
  private readonly api = inject(Api);
  private readonly prefs = inject(Prefs);
  private readonly session = inject(Session);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);
  private readonly nav = inject(NavController);
  private timer?: ReturnType<typeof setInterval>;

  ionViewWillEnter(): void {
    void this.refresh();
    this.timer = setInterval(() => this.step() === 'waiting' && void this.refresh(), 20000);
  }

  ionViewWillLeave(): void {
    clearInterval(this.timer);
  }

  protected go(s: Step): void {
    this.step.set(s);
    void this.content()?.scrollToTop(0);
    this.voice.prompt(this.i.t(`join.${s}`));
  }

  /** Continue where the vendor stopped, on any phone. */
  protected async refresh(tell = false): Promise<void> {
    this.failed.set(false);
    try {
      const me = await this.work.loadMe();
      if (me.kycStatus === 'APPROVED') {
        this.ui.show(this.i.t('join.approved'));
        return void this.nav.navigateRoot('/tabs/jobs');
      }
      if (tell && me.kycStatus === 'SUBMITTED') this.ui.show(this.i.t('join.still'));
      this.name.set(this.name() || me.name || '');
      this.holder.set(this.holder() || me.name || '');
      const next: Step = !me.membership ? 'about' : me.kycStatus === 'SUBMITTED' ? 'waiting' : !this.papersDone() ? 'papers' : !me.payout ? 'payout' : 'terms';
      if (next === 'about') this.areas.set(await this.api.areas(this.prefs.lang()));
      if (next !== this.step()) this.go(next);
    } catch (e) {
      this.failed.set(true);
      this.ui.error(e);
    }
  }

  protected toSkills(): void {
    void this.run(async () => {
      this.catalog.set(await this.api.catalog(this.town()!.orgId, this.prefs.lang()));
      this.go('skills');
    });
  }

  protected here(): void {
    void this.run(async () => {
      const p = await locate();
      if (p) this.spot.set(p);
      else this.ui.show(this.i.t('join.no_gps'), true);
    });
  }

  protected register(): void {
    void this.run(async () => {
      const t = this.town()!;
      const p = this.spot() ?? t; // no GPS: start from the middle of the town
      this.work.me.set(
        await this.api.register({ name: this.name().trim(), orgId: t.orgId, baseLat: p.lat, baseLng: p.lng, radiusKm: this.radius(), serviceIds: this.picked() }),
      );
      await this.session.refresh(); // the new token carries the branch
      this.holder.set(this.name().trim());
      this.go('papers');
    });
  }

  protected doc(type: DocType) {
    return this.work.me()?.documents.find((d) => d.type === type);
  }

  protected async shoot(type: DocType): Promise<void> {
    const photo = await takePhoto(type === 'SELFIE');
    if (!photo) return;
    await this.run(async () => this.work.me.set(await this.api.document(type, await prepare(photo), type === 'AADHAAR' ? this.last4() : undefined)));
  }

  protected savePayout(): void {
    void this.run(async () => {
      this.work.me.set(await this.api.payout({ kind: this.kind(), holder: this.holder().trim(), account: this.account().trim(), ifsc: this.kind() === 'BANK' ? this.ifsc().trim() : undefined }));
      this.account.set('');
      this.go('terms');
    });
  }

  protected submit(): void {
    void this.run(async () => {
      this.work.me.set(await this.api.submit(this.work.me()!.termsVersion));
      this.agreed.set(false); // agreeing again is a fresh choice
      this.go('waiting');
    });
  }

  protected async logout(): Promise<void> {
    await this.session.logout();
    void this.nav.navigateRoot('/login');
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
