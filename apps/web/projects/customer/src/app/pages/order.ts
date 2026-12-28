import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonAlert, IonContent, IonRouterLinkWithHref, NavController } from '@ionic/angular';
import type { OrderStatus } from '@hs/shared';
import { Api } from '../core/api';
import { After } from '../shared/after';
import { Order, OrderItem } from '../core/models';
import { Pay } from '../core/pay';
import { Shop } from '../core/shop';
import { Bar, I18n, Icon, isOver, look, RouteMap, Speak, statusKey, Ui, Voice } from '@hs/web';

const POLL_MS = 6000;
const STEPS: OrderStatus[] = ['BOOKED', 'ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'PAID'];

/** Follows one booking: status, start code, extra items to approve, payment. Refreshes itself while the page is open. */
@Component({
  imports: [RouterLink, IonRouterLinkWithHref, After, RouteMap, IonContent, IonAlert, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="o()?.orderNo ?? ''" back="/tabs/orders" />
    <ion-content>
      @if (o(); as o) {
        <div class="hero-band top"><div class="state" [class]="look(o.status).tone">
          <span class="badge" [class.pulse]="!over(o.status)"><hs-icon [name]="look(o.status).icon" [size]="34" /></span>
          <div class="grow"><h1 aria-live="polite">{{ i.t(key(o.status)) }}</h1><p>{{ i.date(o.slotStart, { weekday: 'long', day: 'numeric', month: 'long' }) }}, {{ i.slot(o.slotStart, o.slotEnd) }}@if (o.days) { · {{ i.t('slot.days', { n: o.days }) }} }</p></div>
          <hs-speak [text]="i.t(key(o.status))" />
        </div>@if (steps().length) { <div class="track" aria-hidden="true">@for (s of steps(); track s.status) { <i [class.done]="s.at" [class.now]="s.now && !over(o.status)"></i> }</div> }</div>
        <div class="wrap">
          @if (o.vendorLocation; as v) { <hs-route-map [home]="o.address" [worker]="v" /> }
          @for (x of waiting(); track x.id) {
            <section class="card ask stack">
              <h2>{{ i.t('order.extra') }}</h2>
              <div class="row"><b class="grow">{{ x.name }} × {{ x.qty }}</b><hs-speak [text]="x.name + ', ' + i.t('say.rupees', { n: x.linePaise / 100 })" /><span class="num big">{{ i.money(x.linePaise) }}</span></div>
              <div class="two"><button type="button" class="btn light" [disabled]="busy()" (click)="decide(x, false)">{{ i.t('order.extra_no') }}</button><button type="button" class="btn" [disabled]="busy()" (click)="decide(x, true)">{{ i.t('order.extra_yes') }}</button></div>
            </section>
          }
          @if (showOtp()) {
            <section class="card otp">
              <div class="row"><h2 class="grow">{{ i.t('order.code') }}</h2><hs-speak [text]="i.t('order.code') + '. ' + o.startOtp.split('').join(', ')" /></div>
              <b class="digits">{{ o.startOtp }}</b><p>{{ i.t('order.code_sub') }}</p>
            </section>
          }
          @if (o.fee; as f) {
            <section class="card stack"><div class="row"><h2 class="grow">{{ i.t(o.status === 'NO_SHOW' ? 'fee.visit' : 'fee.cancel') }}</h2><hs-speak [text]="i.t(o.status === 'NO_SHOW' ? 'fee.visit' : 'fee.cancel') + ', ' + i.t('say.rupees', { n: f.feePaise / 100 })" /><span class="num big" [class.gone]="f.status === 'WAIVED'">{{ i.money(f.feePaise) }}</span></div>
              @if (f.duePaise > 0) { <button type="button" class="btn sun block" [disabled]="busy()" (click)="pay()">{{ i.t('order.pay_now') }}</button> } @else { <p class="muted">{{ i.t(f.status === 'WAIVED' ? 'fee.waived' : 'fee.paid') }}</p> }</section>
          }
          @if (refund() > 0) { <p class="note">{{ i.t('fee.refund', { p: i.money(refund()) }) }}</p> }
          @if (o.kind === 'REVISIT') { <div class="note row"><span class="grow">{{ i.t('again.free') }}</span><hs-speak [text]="i.t('again.free')" /></div> }
          @if (o.stages; as st) {
            <section class="card stack"><h2>{{ i.t('confirm.stages') }}</h2>
              @for (s of st; track $index; let n = $index, last = $last) { <div class="row part" [class.paid]="s.state === 'PAID'"><hs-icon [name]="s.state === 'PAID' ? 'check' : 'cash'" [size]="24" /><span class="grow">{{ i.t(n === 0 ? 'stage.first' : last ? 'stage.last' : 'stage.mid') }}</span><b class="num">{{ i.money(s.amountPaise) }}</b></div> }</section>
          }
          @if (o.claim?.status === 'WAITING') {
            <section class="card ask stack">
              <div class="row"><h2 class="grow">{{ i.t(o.claim!.method === 'CASH' ? 'claim.cash' : 'claim.upi', { p: i.money(o.claim!.amountPaise) }) }}</h2><hs-speak [text]="i.t(o.claim!.method === 'CASH' ? 'claim.cash' : 'claim.upi', { p: i.t('say.rupees', { n: o.claim!.amountPaise / 100 }) })" /></div>
              <p class="muted">{{ i.t('claim.sub') }}</p>
              <div class="two"><button type="button" class="btn light" [disabled]="busy()" (click)="gave(false)">{{ i.t('claim.no') }}</button><button type="button" class="btn" [disabled]="busy()" (click)="gave(true)">{{ i.t('claim.yes') }}</button></div>
            </section>
          } @else if (due() > 0) {
            <section class="card stack"><div class="row"><h2 class="grow">{{ i.t('order.to_pay') }}</h2><span class="num big">{{ i.money(due()) }}</span></div>
              @if (o.claim) { <p class="note">{{ i.t('claim.told') }}</p> }
              <button type="button" class="btn sun block" [disabled]="busy()" (click)="pay()"><hs-icon name="phone" [size]="24" />{{ i.t('order.pay_now') }}</button>
              @if ((o.status === 'COMPLETED' || o.status === 'IN_PROGRESS') && o.paymentMode !== 'ONLINE_PREPAID') { <p class="muted center">{{ i.t('order.or_cash') }}</p> }</section>
          }
          @if (o.vendor; as v) {
            <section class="card row"><span class="face">@if (face(); as f) { <img [src]="f" [alt]="v.name" /> } @else { <hs-icon name="user" [size]="24" /> }</span><div class="grow"><span class="muted small">{{ i.t('order.vendor') }}</span><h2>{{ v.name }}</h2></div>
              @if (v.rating) { <span class="row rate"><hs-icon name="star" [size]="24" /><b class="num">{{ v.rating.toFixed(1) }}</b></span> }</section>
            @if (o.chat?.open || o.chat?.unread) { <a class="btn light" [routerLink]="['/chat', o.id]"><hs-icon name="chat" [size]="24" />{{ i.t('chat.to_vendor') }}@if (o.chat!.unread) { <span class="count">{{ o.chat!.unread }}</span> }</a> }
            @if (o.canCall) { <div class="row"><button type="button" class="btn light grow" [disabled]="busy()" (click)="call()"><hs-icon name="call" [size]="24" />{{ i.t('call.vendor') }}</button><hs-speak [text]="i.t('call.vendor') + '. ' + i.t('call.hidden')" /></div> }
          }
          @if (steps().length) {
            <ol class="card steps">
              @for (s of steps(); track s.status) {
                <li [class.done]="s.at" [class.now]="s.now"><span class="dot"></span><span class="grow">{{ i.t(s.status === 'BOOKED' ? 'order.step_booked' : key(s.status)) }}</span>@if (s.at) { <time class="muted small">{{ i.date(s.at, { hour: 'numeric', minute: '2-digit' }) }}</time> }</li>
              }
            </ol>
          }
          <section class="card pad0">
            @for (x of o.items; track x.id) {
              @if (x.state !== 'DECLINED') { <div class="row item"><span class="grow">{{ x.name }} × {{ x.qty }}</span><span class="num" [class.muted]="x.state !== 'OK'">{{ i.money(x.linePaise) }}</span></div> }
            }
            @if (o.discountPaise) { <div class="row item"><span class="grow">{{ i.t('order.discount') }}</span><span class="num">−{{ i.money(o.discountPaise) }}</span></div> }
            <div class="row item"><h2 class="grow">{{ i.t('cart.total') }}</h2><span class="num big">{{ i.money(o.totalPaise) }}</span></div>
          </section>
          @if (o.photos.length) {
            <section class="card stack"><h2>{{ i.t('order.photos') }}</h2><div class="pics">@for (x of o.photos; track x.id) { <figure>@if (pics()[x.id]; as u) { <img [src]="u" [alt]="i.t('photo.' + x.kind)" /> } @else { <span class="ph"></span> }<figcaption>{{ i.t('photo.' + x.kind) }}<br /><span class="muted small">{{ i.date(x.takenAt, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) }}</span></figcaption></figure> }</div></section>
          }
          @for (r of o.related; track r.id) { <a class="card row rel" [routerLink]="['/order', r.id]"><hs-icon [name]="r.how === 'SAME_CART' ? 'user' : 'tool'" [size]="24" /><span class="grow"><b>{{ i.t('rel.' + r.how) }}</b><br /><span class="muted">{{ i.date(r.slotStart, { weekday: 'short', day: 'numeric', month: 'short' }) }} · {{ i.t(key(r.status)) }}</span></span><hs-icon name="next" [size]="20" /></a> }
          <section class="card row"><hs-icon name="pin" [size]="24" /><span class="grow"><b>{{ o.address.line1 }}</b><br /><span class="muted">{{ o.address.area }}, {{ o.address.city }} – {{ o.address.pincode }}</span></span></section>
          <hs-after [o]="o" (changed)="refresh()" />
          @if (canRepeat()) { <button type="button" class="btn block" (click)="repeat()"><hs-icon name="booking" [size]="24" />{{ i.t('repeat.do') }}</button> }
          @if (o.canMove) { <a class="btn light block" [routerLink]="['/order', o.id, 'time']"><hs-icon name="clock" [size]="24" />{{ i.t('move.do') }}</a> }
          @if (canCancel()) {
            <button type="button" class="btn danger" (click)="askCancel()">{{ i.t('order.cancel') }}</button>
          }
        </div>
      }
    </ion-content>
    <ion-alert [isOpen]="asking()" [header]="i.t('order.cancel_ask')" [message]="o()?.cancelFeePaise ? i.t('fee.if_cancel', { p: i.money(o()!.cancelFeePaise) }) : ''" [buttons]="cancelButtons()" (didDismiss)="asking.set(false)" />
  `,
  styles: `
    .top { padding: 20px max(16px, calc(50% - 324px)) 24px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; } .state { display: flex; align-items: center; gap: 18px; } .state h1 { font-size: 1.7em; }
    .badge { width: 64px; height: 64px; flex: none; display: grid; place-items: center; border-radius: 20px; background: #34d399; color: #04352a; } .wait .badge { background: var(--turmeric); color: #3d2800; } .work .badge { background: #7aa2ff; color: #0b1a4d; } .bad .badge { background: #ff8b9a; color: #4b0712; } .badge.pulse::before, .badge.pulse::after { border-color: #fff; }
    .otp { background: var(--hero); color: #fff; border: 0; text-align: center; } .otp h2 { text-align: left; } .digits { display: block; font-family: var(--display); font-size: 3.4em; letter-spacing: 0.28em; padding-left: 0.28em; line-height: 1.3; font-weight: 600; }
    .part { color: var(--ink); } .part.paid { color: var(--go); } .rel { color: var(--ink); text-decoration: none; } .pics { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 12px; } figure { margin: 0; } figure img, .ph { display: block; width: 100%; height: 132px; object-fit: cover; border-radius: 10px; background: var(--brinjal-soft); }
    .ask { border: 2px solid var(--work); } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .big { font-size: 1.3em; } .item { padding: 12px 16px; } .gone { text-decoration: line-through; opacity: 0.6; }
    .face { width: 60px; height: 60px; border-radius: 50%; background: var(--brinjal-soft); color: var(--brinjal); display: grid; place-items: center; }   .face img { display: block; width: 84px; height: 84px; object-fit: cover; border-radius: 50%; } .face:has(img) { flex: none; width: 84px; height: 84px; } .rate { gap: 6px; } .rate hs-icon { color: var(--star); --solid: currentColor; }
    .steps { list-style: none; margin: 0; display: grid; } .steps li { position: relative; display: flex; gap: 14px; align-items: center; min-height: 44px; color: var(--muted); }
    .steps li + li::before { content: ''; position: absolute; left: 8px; top: -13px; height: 26px; width: 2px; background: var(--line); } .steps li.done + li.done::before { background: var(--go); }
    .dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid var(--edge); background: var(--card); z-index: 1; } .done .dot { background: var(--go); border-color: var(--go); }
    .steps .done { color: var(--ink); } .steps .now { font-weight: 600; } section > hs-icon { color: var(--brinjal); }
  `,
})
export class OrderPage {
  protected readonly i = inject(I18n);
  protected readonly look = look;
  protected readonly over = isOver;
  protected readonly key = statusKey;
  protected readonly o = signal<Order | null>(null);
  protected readonly face = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly asking = signal(false);
  protected readonly waiting = computed(() => (this.o()?.items ?? []).filter((x) => x.state === 'WAITING_APPROVAL'));
  protected readonly due = computed(() => this.o()?.payNowPaise ?? 0);
  protected readonly pics = signal<Record<string, string>>({});
  private readonly asked = new Set<string>();
  /** Money of a cancelled booking that comes back: what was paid, less a paid fee. */
  protected readonly refund = computed(() => {
    const o = this.o();
    if (!o || !['CANCELLED', 'NO_SHOW'].includes(o.status)) return 0;
    return o.paidPaise - (o.fee && o.fee.status !== 'WAIVED' ? o.fee.feePaise - o.fee.duePaise : 0);
  });
  protected readonly showOtp = computed(() => ['ASSIGNED', 'ON_THE_WAY', 'ARRIVED'].includes(this.o()?.status ?? ''));
  protected readonly canCancel = computed(() => ['PENDING_PAYMENT', 'BOOKED', 'ESCALATED', 'ASSIGNED', 'ON_THE_WAY'].includes(this.o()?.status ?? ''));
  protected readonly canRepeat = computed(() => ['PAID', 'CLOSED', 'CANCELLED'].includes(this.o()?.status ?? '') && this.o()!.items.some((x) => x.state === 'OK' && this.shop.sells(x.variantId)));
  protected readonly steps = computed(() => {
    const o = this.o();
    if (!o || ['PENDING_PAYMENT', 'CANCELLED', 'NO_SHOW'].includes(o.status)) return [];
    const now = o.status === 'ESCALATED' ? 'BOOKED' : o.status === 'CLOSED' ? 'PAID' : o.status;
    const reached = STEPS.indexOf(now as OrderStatus);
    return STEPS.map((status, n) => ({ status, now: n === reached, at: n <= reached ? o.timeline.find((t) => t.status === status)?.at : undefined }));
  });
  protected readonly cancelButtons = computed(() => [
    { text: this.i.t('order.keep'), role: 'cancel' },
    { text: this.i.t('order.cancel'), role: 'destructive', handler: () => void this.cancel() },
  ]);
  private readonly api = inject(Api);
  private readonly payment = inject(Pay);
  private readonly shop = inject(Shop);
  private readonly nav = inject(NavController);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);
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
      if (!document.hidden && !this.busy()) this.accept(await this.api.order(this.id));
    } catch (e) {
      if (first) this.ui.error(e); // later failures just try again
    }
    const status = this.o()?.status;
    if (this.visible && !(status && isOver(status))) this.timer = setTimeout(() => void this.poll(), POLL_MS);
  }

  /** Speak only real changes, not every refresh. */
  private accept(next: Order): void {
    const prev = this.o();
    this.o.set(next);
    if (next.vendor?.name !== prev?.vendor?.name || next.vendor?.hasPhoto !== prev?.vendor?.hasPhoto) void this.loadFace(next);
    for (const x of next.photos) {
      if (this.asked.has(x.id)) continue;
      this.asked.add(x.id);
      void this.api.jobPhoto(next.id, x.id).then((b) => this.pics.update((v) => ({ ...v, [x.id]: URL.createObjectURL(b) }))).catch(() => this.asked.delete(x.id));
    }
    if (prev?.status !== next.status) this.voice.prompt(this.i.t(statusKey(next.status)));
    if (next.claim?.status === 'WAITING' && prev?.claim?.status !== 'WAITING') this.voice.prompt(this.i.t(next.claim.method === 'CASH' ? 'claim.cash' : 'claim.upi', { p: this.i.t('say.rupees', { n: next.claim.amountPaise / 100 }) }));
    if (this.waiting().length > (prev?.items.filter((x) => x.state === 'WAITING_APPROVAL').length ?? 0)) this.voice.prompt(this.i.t('order.extra'));
  }

  private async loadFace(o: Order): Promise<void> {
    const old = this.face();
    this.face.set(null);
    if (old) URL.revokeObjectURL(old);
    if (!o.vendor?.hasPhoto) return;
    const photo = await this.api.vendorPhoto(o.id).catch(() => null);
    if (photo) this.face.set(URL.createObjectURL(photo));
  }

  protected refresh(): void {
    void this.api.order(this.id).then((o) => this.accept(o)).catch((e) => this.ui.error(e));
  }

  protected askCancel(): void {
    const fee = this.o()!.cancelFeePaise;
    this.voice.prompt(`${this.i.t('order.cancel_ask')} ${fee ? this.i.t('fee.if_cancel', { p: this.i.t('say.rupees', { n: fee / 100 }) }) : ''}`);
    this.asking.set(true);
  }

  /** If the worker set out meanwhile there is a fee now: show it and ask again. */
  private async cancel(): Promise<void> {
    const seen = this.o()!.cancelFeePaise;
    await this.act(() => this.api.cancel(this.id, seen));
    const o = this.o()!;
    if (this.canCancel()) {
      const now = await this.api.order(this.id).catch(() => o);
      this.accept(now);
      if (now.cancelFeePaise > seen) {
        // The first question is still closing; opening the second at once would close it too
        while (this.asking()) await new Promise((r) => setTimeout(r, 50));
        this.askCancel();
      }
    }
  }

  protected decide(x: OrderItem, yes: boolean): void {
    void this.act(() => this.api.decideExtra(this.id, x.id, yes));
  }

  protected call(): void {
    void this.act(async () => {
      await this.api.call(this.id);
      this.ui.show(this.i.t('call.ringing'));
      return this.o()!;
    });
  }

  /** The same work again: into the cart, at today's prices. */
  protected repeat(): void {
    for (const x of this.o()!.items) if (x.state === 'OK' && this.shop.sells(x.variantId)) this.shop.setQty(x.variantId, x.qty);
    void this.nav.navigateForward('/cart');
  }

  /** The vendor says I paid them. Only my yes makes it a payment. */
  protected gave(yes: boolean): void {
    void this.act(() => this.api.paidToVendor(this.id, yes));
  }

  protected pay(): void {
    void this.act(async () => {
      const paid = await this.payment.open(this.id, await this.api.pay(this.id), this.i.t('app.name'));
      if (paid) this.ui.show(this.i.t('order.paid_thanks'));
      return this.api.order(this.id);
    });
  }

  private async act(fn: () => Promise<Order>): Promise<void> {
    if (this.busy()) return;
    this.ui.begin();
    this.busy.set(true);
    try {
      this.accept(await fn());
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
      void this.poll();
    }
  }
}
