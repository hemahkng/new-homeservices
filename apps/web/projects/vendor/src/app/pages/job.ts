import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonAlert, IonContent, IonModal, IonRouterLinkWithHref, NavController } from '@ionic/angular';
import { Capacitor } from '@capacitor/core';
import { Bar, I18n, Icon, iconFor, locate, look, metresBetween, Qr, RouteMap, SAME_PLACE_M, Speak, Ui, Voice, prepare, takePhoto } from '@hs/web';
import { Api, Job } from '../core/api';
import { Work } from '../core/work';

/** One job, one big button at a time: go → reached → code → photo before → photo after → done → money. */
@Component({
  imports: [Qr, RouteMap, RouterLink, IonRouterLinkWithHref, IonContent, IonModal, IonAlert, FormsModule, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="j()?.orderNo ?? ''" back="/tabs/jobs" />
    <ion-content>
      @if (j(); as j) {
        <div class="state hero-band" [class]="look(j.status).tone"><span class="badge" [class.pulse]="j.status === 'ON_THE_WAY' || j.status === 'IN_PROGRESS'"><hs-icon [name]="look(j.status).icon" [size]="32" /></span><div class="grow"><h1 aria-live="polite">{{ i.t('status.' + j.status) }}</h1><p>{{ i.date(j.slotStart, { weekday: 'long', day: 'numeric', month: 'long' }) }}, {{ i.slot(j.slotStart, j.slotEnd) }}@if (j.days) { · {{ i.t('slot.days', { n: j.days }) }} }</p></div><hs-speak [text]="i.t('status.' + j.status)" /></div>
        <div class="wrap">
          @if (j.kind === 'REVISIT') { <div class="note row"><span class="grow">{{ i.t('job.again_sub') }}</span><hs-speak [text]="i.t('job.again_sub')" /></div> }
          @if ((j.status === 'COMPLETED' || j.status === 'IN_PROGRESS') && due() > 0 && j.claim?.status === 'WAITING') {
            <section class="card money center stack">
              <span class="spin" aria-hidden="true"><hs-icon name="clock" [size]="34" /></span>
              <h2>{{ i.t('claim.wait') }}</h2><b class="num huge">{{ i.money(j.claim!.amountPaise) }}</b><hs-speak [text]="i.t('claim.wait') + '. ' + i.t('claim.wait_sub')" />
              <p class="muted">{{ i.t('claim.wait_sub') }}</p>
            </section>
          } @else if ((j.status === 'COMPLETED' || j.status === 'IN_PROGRESS') && due() > 0) {
            <section class="card money center stack">
              @if (j.claim) { <p class="note bad">{{ i.t('claim.denied') }}</p> }
              <h2>{{ i.t('job.collect') }}</h2><b class="num huge">{{ i.money(due()) }}</b><hs-speak [text]="i.t('job.collect') + ' ' + i.t('say.rupees', { n: due() / 100 })" />
              @if (j.canPayOnline) { <button type="button" class="btn sun block tall" [disabled]="busy()" (click)="showQr()"><hs-icon name="qr" [size]="24" />{{ i.t('job.online') }}</button> }
              <button type="button" class="btn light block tall" [disabled]="busy()" (click)="ask('CASH')"><hs-icon name="cash" [size]="24" />{{ i.t('job.got_cash') }}</button>
              <button type="button" class="btn light block" [disabled]="busy()" (click)="ask('UPI_TO_VENDOR')"><hs-icon name="phone" [size]="24" />{{ i.t('job.got_upi') }}</button>
              <p class="muted small">{{ i.t('job.online_too') }}</p>
            </section>
          }
          @if (j.status === 'PAID' || j.status === 'CLOSED') {
            <section class="card money center stack"><h2>{{ i.t('job.earned') }}</h2><b class="num huge">{{ i.money(j.earningsPaise) }}</b><hs-speak [text]="i.t('job.earned') + ' ' + i.t('say.rupees', { n: j.earningsPaise / 100 })" /></section>
          }
          @if (j.status === 'ARRIVED') {
            <form class="card stack" (ngSubmit)="start()">
              <div class="row"><h2 class="grow">{{ i.t('job.ask_code') }}</h2><hs-speak [text]="i.t('job.ask_code')" /></div>
              <input class="code" name="otp" [attr.aria-label]="i.t('job.ask_code')" inputmode="numeric" autocomplete="off" maxlength="4" [ngModel]="otp()" (ngModelChange)="otp.set($event.replace(notDigit, ''))" />
              <button class="btn block tall go" [disabled]="busy() || otp().length !== 4">{{ i.t('job.start') }}</button>
              <button type="button" class="btn danger" [disabled]="busy()" (click)="nobody.set(true)">{{ i.t('job.nobody') }}</button>
            </form>
          }
          @if (j.status === 'IN_PROGRESS') {
            <div class="shots">
              @for (k of j.stages ? long : kinds; track k) {
                <button type="button" class="shot" [class.ok]="j.photos[k]" [disabled]="busy()" (click)="shoot(k)"><hs-icon [name]="j.photos[k] ? 'check' : 'camera'" [size]="28" /><b>{{ i.t('job.photo_' + k) }}</b>@if (j.photos[k]) { <span class="small">{{ i.t('job.photo_count', { n: j.photos[k] }) }}</span> }</button>
              }
            </div>
            @if (j.stages && j.stageReached < j.stages.length - 1) { <button type="button" class="btn block tall" [disabled]="busy() || j.photos.PROGRESS < j.stageReached" (click)="stage()"><hs-icon name="check" [size]="24" />{{ i.t('job.part_done') }}</button><p class="muted center">{{ i.t('job.part_sub', { p: i.money(j.stages[j.stageReached].amountPaise) }) }}</p> }
            <button type="button" class="btn light block" [disabled]="busy()" (click)="adding.set(true)"><hs-icon name="plus" [size]="24" />{{ i.t('job.extra') }}</button>
          }
          @if (house(); as h) { <hs-route-map [home]="h" [worker]="j.status === 'ON_THE_WAY' ? work.at() : null" /> }
          @if (j.address.line1) {
            <section class="card stack"><div class="row"><hs-icon name="pin" [size]="26" /><span class="grow"><b>{{ j.address.line1 }}</b><br />{{ j.address.area }}, {{ j.address.city }} – {{ j.address.pincode }}@if (j.address.landmark) { <br /><span class="muted">{{ j.address.landmark }}</span> }</span></div>
              <div class="row"><hs-icon name="user" [size]="26" /><b class="grow">{{ j.customer.name }}</b></div>
            @if (j.chat?.open || j.chat?.unread) { <a class="btn light" [routerLink]="['/chat', j.id]"><hs-icon name="chat" [size]="24" />{{ i.t('chat.to_customer') }}@if (j.chat!.unread) { <span class="count">{{ j.chat!.unread }}</span> }</a> }
              @if (j.canCall) { <div class="row"><button type="button" class="btn light grow" [disabled]="busy()" (click)="call()"><hs-icon name="call" [size]="24" />{{ i.t('call.customer') }}</button><hs-speak [text]="i.t('call.customer') + '. ' + i.t('call.hidden')" /></div> }
              @if (j.status === 'ASSIGNED' || j.status === 'ON_THE_WAY') { <a class="btn light" target="_blank" rel="noopener" [href]="google()"><hs-icon name="locate" [size]="24" />{{ i.t('job.map') }}</a> }
            </section>
          } @else { <section class="card row"><hs-icon name="pin" [size]="24" /><span>{{ j.address.area }}, {{ j.address.city }}</span></section> }
          <section class="card pad0">
            @for (x of j.items; track x.id) { <div class="row item" [class.off]="x.state === 'DECLINED'"><span class="grow">{{ x.name }} × {{ x.qty }}@if (x.state !== 'OK') { <br /><b class="small" [class.w]="x.state === 'WAITING_APPROVAL'">{{ i.t('job.' + x.state) }}</b> }</span><span class="num">{{ i.money(x.linePaise) }}</span></div> }
            <div class="row item"><b class="grow">{{ i.t('offer.you_get') }}</b><b class="num">{{ i.money(j.earningsPaise) }}</b></div>
          </section>
        </div>
      }
    </ion-content>
    @if (main(); as m) { <div class="dock"><div><button type="button" class="btn block tall go" [disabled]="busy() || m.blocked" (click)="m.run()"><hs-icon [name]="m.icon" [size]="24" />{{ i.t(m.text) }}</button></div></div> }
    <ion-modal class="talk" [isOpen]="adding()" (didDismiss)="adding.set(false)">
      <ng-template><div class="sheet stack"><h2>{{ i.t('job.extra_pick') }}</h2><p class="muted">{{ i.t('job.extra_sub') }}</p>
        <div class="card pad0 list">@for (v of variants(); track v.id) { <button type="button" class="row item" [disabled]="busy()" (click)="extra(v.id)"><hs-icon [name]="icon(v.code)" [size]="26" /><b class="grow">{{ v.name }}</b><span class="num">{{ i.money(v.pricePaise) }}</span></button> }</div>
        <button type="button" class="btn quiet" (click)="adding.set(false)">{{ i.t('common.close') }}</button></div></ng-template>
    </ion-modal>
    <ion-modal class="talk" [isOpen]="!!qr()" (didDismiss)="qr.set(null)">
      <ng-template><div class="sheet stack center">@if (qr(); as q) {
        <h2>{{ i.t('job.scan') }}</h2><b class="num huge">{{ i.money(q.amountPaise) }}</b><hs-speak [text]="i.t('job.scan')" />
        <hs-qr class="code-pic" [text]="q.url" [label]="i.t('job.scan')" />
        <p class="muted">{{ i.t('job.scan_sub') }}</p>
        <a class="btn light block" target="_blank" rel="noopener" [href]="q.url">{{ i.t('job.open_link') }}</a>
        <button type="button" class="btn quiet" (click)="qr.set(null)">{{ i.t('common.close') }}</button> }</div></ng-template>
    </ion-modal>
    <ion-alert [isOpen]="!!asking()" [header]="asking() ? i.t(asking() === 'CASH' ? 'job.sure_cash' : 'job.sure_upi', { p: i.money(due()) }) : ''" [buttons]="collectButtons()" (didDismiss)="asking.set(null)" />
    <ion-alert [isOpen]="nobody()" [header]="i.t('job.nobody_sure')" [buttons]="nobodyButtons()" (didDismiss)="nobody.set(false)" />
  `,
  styles: `
    .state { display: flex; align-items: center; gap: 16px; padding: 20px max(16px, calc(50% - 324px)); } .state h1 { font-size: 1.5em; } .badge { width: 58px; height: 58px; flex: none; display: grid; place-items: center; border-radius: 18px; background: #34d399; color: #04352a; } .work .badge { background: #7aa2ff; color: #0b1a4d; } .bad .badge { background: #ff8b9a; color: #4b0712; } .badge.pulse::before, .badge.pulse::after { border-color: #fff; }
    .tall { min-height: 60px; font-size: 1.1em; } .btn.go { background: linear-gradient(135deg, #12b76a, #067647) !important; } .item { padding: 13px 16px; width: 100%; background: none; border: 0; text-align: left; } .off { opacity: 0.55; } .w { color: #8a5a00; }
    .money { justify-items: center; } .huge { font-size: 3em; line-height: 1.15; } .card hs-icon { color: var(--brinjal); }
    .code-pic { width: min(260px, 70vw); margin: 0 auto; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; } .spin { color: var(--turmeric); } .note.bad { background: var(--bad-soft); color: var(--bad); }
    .code { min-height: 84px; text-align: center; font-size: 2.6em; font-weight: 600; letter-spacing: 0.4em; padding-left: 0.4em; border: 2px solid var(--brinjal); border-radius: 12px; background: #fff; width: 100%; }
    .shots { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .shot { display: grid; justify-items: center; align-content: center; gap: 8px; min-height: 156px; padding: 12px; border: 2px dashed var(--brinjal); border-radius: var(--radius); background: var(--card); color: var(--brinjal); } .shot.ok { border: 2px solid var(--go); background: var(--go-soft); color: var(--go); }
    .sheet { padding: 20px 16px calc(12px + env(safe-area-inset-bottom)); } .list { max-height: 50vh; overflow: auto; }
  `,
})
export class JobPage {
  protected readonly i = inject(I18n);
  protected readonly look = look;
  protected readonly icon = iconFor;
  protected readonly notDigit = /\D/g;
  protected readonly kinds = ['BEFORE', 'AFTER'] as const;
  protected readonly long = ['BEFORE', 'PROGRESS', 'AFTER'] as const;
  protected readonly j = signal<Job | null>(null);
  protected readonly busy = signal(false);
  protected readonly otp = signal('');
  protected readonly adding = signal(false);
  protected readonly nobody = signal(false);
  protected readonly asking = signal<'CASH' | 'UPI_TO_VENDOR' | null>(null);
  protected readonly qr = signal<{ url: string; amountPaise: number } | null>(null);
  protected readonly due = computed(() => this.j()?.payNowPaise ?? 0);
  protected readonly work = inject(Work);
  protected readonly house = computed(() => {
    const j = this.j();
    const a = j?.address;
    return a?.lat !== undefined && a.lng !== undefined && (j!.status === 'ASSIGNED' || j!.status === 'ON_THE_WAY') ? { lat: a.lat, lng: a.lng } : null;
  });
  /** Google Maps: turn by turn on a phone; on a computer the start is given too, or Google leaves it empty. At the house already: just the house. */
  protected readonly google = computed(() => {
    const a = this.house();
    if (!a) return '';
    const to = `${a.lat},${a.lng}`;
    const me = this.j()!.status === 'ON_THE_WAY' ? this.work.at() : null;
    if (me && metresBetween(me, a) < SAME_PLACE_M) return `https://www.google.com/maps/search/?api=1&query=${to}`;
    const phone = Capacitor.isNativePlatform() || matchMedia('(pointer: coarse)').matches;
    return `https://www.google.com/maps/dir/?api=1&destination=${to}&travelmode=two-wheeler${phone ? '&dir_action=navigate' : me ? `&origin=${me.lat},${me.lng}` : ''}`;
  });
  /** Extra work the vendor may offer: only what they are approved for. */
  protected readonly variants = computed(() => {
    const mine = new Set(this.work.me()?.skills.filter((s) => s.approved).map((s) => s.serviceId));
    return this.work.servicesOf(this.j()?.orgId).filter((s) => mine.has(s.id)).flatMap((s) => s.variants);
  });
  protected readonly main = computed(() => {
    const j = this.j();
    if (j?.status === 'ASSIGNED') return { text: 'job.go', icon: 'truck', blocked: false, run: () => this.act(() => this.api.step(this.id, 'on-the-way')) };
    if (j?.status === 'ON_THE_WAY') return { text: 'job.reached', icon: 'home', blocked: false, run: () => this.reached() };
    if (j?.status === 'IN_PROGRESS') {
      const waiting = j.items.some((x) => x.state === 'WAITING_APPROVAL');
      return { text: waiting ? 'job.wait_customer' : 'job.done', icon: waiting ? 'clock' : 'check', blocked: waiting || !j.photos.BEFORE || !j.photos.AFTER, run: () => this.act(() => this.api.step(this.id, 'complete')) };
    }
    return null;
  });
  protected readonly collectButtons = computed(() => [
    { text: this.i.t('job.not_yet'), role: 'cancel' },
    { text: this.i.t('job.yes_got'), handler: () => void this.collect(this.asking()!) },
  ]);
  protected readonly nobodyButtons = computed(() => [
    { text: this.i.t('job.wait_more'), role: 'cancel' },
    { text: this.i.t('job.nobody_yes'), role: 'destructive', handler: () => void this.act(() => this.api.step(this.id, 'no-show')) },
  ]);
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);
  private readonly nav = inject(NavController);
  private readonly id = inject(ActivatedRoute).snapshot.params['id'] as string;
  private timer?: ReturnType<typeof setTimeout>;
  private visible = false;

  ionViewWillEnter(): void {
    this.visible = true;
    void this.poll(true);
  }

  ionViewWillLeave(): void {
    this.visible = false;
    clearTimeout(this.timer);
  }

  private async poll(first = false): Promise<void> {
    clearTimeout(this.timer);
    try {
      if (!this.busy() && !document.hidden) this.accept(await this.api.job(this.id));
    } catch (e) {
      if (this.ui.errorCode(e) === 'not_found') {
        // Reassigned or cancelled by the office.
        this.ui.show(this.i.t('job.gone'), true);
        return void this.nav.navigateRoot('/tabs/jobs');
      }
      if (first) this.ui.error(e);
    }
    if (this.visible && !['PAID', 'CLOSED', 'CANCELLED', 'NO_SHOW'].includes(this.j()?.status ?? '')) this.timer = setTimeout(() => void this.poll(), 6000);
  }

  private accept(next: Job): void {
    const prev = this.j();
    this.j.set(next);
    if (this.qr() && next.payNowPaise < this.qr()!.amountPaise) {
      this.qr.set(null);
      this.ui.show(this.i.t('job.came'));
    }
    this.work.track(next);
    this.work.needCatalog(next.orgId);
    if (prev?.status !== next.status) this.voice.prompt(this.i.t(`status.${next.status}`));
    else if (prev.items.some((x) => x.state === 'WAITING_APPROVAL') && !next.items.some((x) => x.state === 'WAITING_APPROVAL')) this.ui.show(this.i.t('job.answered'));
  }

  private async reached(): Promise<void> {
    await this.act(async () => {
      const p = await locate();
      if (!p) throw new Error('gps');
      return this.api.arrived(this.id, p);
    });
  }

  protected call(): void {
    void this.act(async () => {
      await this.api.call(this.id);
      this.ui.show(this.i.t('call.ringing'));
      return this.j()!;
    });
  }

  /** Half done: the customer is asked for the next payment. */
  protected stage(): void {
    void this.act(() => this.api.step(this.id, 'stage'));
  }

  protected start(): void {
    void this.act(() => this.api.start(this.id, this.otp())).then(() => this.otp.set(''));
  }

  protected async shoot(kind: 'BEFORE' | 'PROGRESS' | 'AFTER'): Promise<void> {
    const photo = await takePhoto();
    if (!photo) return;
    await this.act(async () => {
      const p = await locate();
      if (!p) throw new Error('gps');
      const now = new Date();
      const stamp = `${this.j()!.orderNo}  ${now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}  ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
      return this.api.photo(this.id, kind, { ...p, takenAt: now.toISOString() }, await prepare(photo, stamp));
    });
  }

  protected extra(variantId: string): void {
    void this.act(() => this.api.extra(this.id, variantId, 1)).then(() => this.adding.set(false));
  }

  /** Paying online: this page changes by itself as soon as the money is there. */
  protected showQr(): void {
    void this.act(async () => {
      this.qr.set(await this.api.payLink(this.id));
      return this.j()!;
    });
  }

  protected ask(m: 'CASH' | 'UPI_TO_VENDOR'): void {
    this.asking.set(m);
  }

  private collect(m: 'CASH' | 'UPI_TO_VENDOR'): Promise<void> {
    return this.act(() => this.api.collect(this.id, this.due(), m));
  }

  private async act(fn: () => Promise<Job>): Promise<void> {
    if (this.busy()) return;
    this.ui.begin();
    this.busy.set(true);
    try {
      this.accept(await fn());
    } catch (e) {
      if (e instanceof Error && e.message === 'gps') this.ui.show(this.i.t('job.no_gps'), true);
      else this.ui.error(e);
    } finally {
      this.busy.set(false);
      void this.poll();
    }
  }
}
