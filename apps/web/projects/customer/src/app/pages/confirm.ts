import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, NavController } from '@ionic/angular';
import { Api } from '../core/api';
import { Quote, QuotePart } from '../core/models';
import { Pay } from '../core/pay';
import { Shop } from '../core/shop';
import { Bar, I18n, Icon, Prefs, Speak, Ui, Voice, Push } from '@hs/web';

/** Last look before booking. The price is the server's quote: what is shown here is what is charged. */
@Component({
  imports: [IonContent, FormsModule, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="i.t('confirm.title')" back="/book/slot" />
    <ion-content>
      <div class="wrap">
        <div class="card pad0">
          @if (shop.slot(); as s) { <div class="row line"><hs-icon name="clock" [size]="24" /><span class="grow"><b>{{ i.date(s.start, { weekday: 'long', day: 'numeric', month: 'long' }) }}</b><br />{{ i.slot(s.start, s.end) }}</span></div> }
          @if (shop.address(); as a) { <div class="row line"><hs-icon name="pin" [size]="24" /><span class="grow"><b>{{ a.line1 }}</b><br />{{ a.area }}, {{ a.city }} – {{ a.pincode }}</span></div> }
        </div>
        @if (quote(); as q) {
          @if (q.parts.length > 1) {
            <section class="card stack"><div class="row"><h2 class="grow">{{ i.t('confirm.people', { n: q.parts.length }) }}</h2><hs-speak [text]="i.t('confirm.people', { n: q.parts.length }) + '. ' + i.t('confirm.people_sub')" /></div><p class="muted">{{ i.t('confirm.people_sub') }}</p>
              @for (p of q.parts; track $index) { <div class="row"><hs-icon name="user" [size]="24" /><span class="grow"><b>{{ names(q, p.variantIds) }}</b>@if (p.days) { <br /><span class="muted">{{ i.slot(p.slotStart, p.slotEnd) }}</span> }</span><span class="num">{{ i.money(p.totalPaise) }}</span></div> }</section>
          }
          <div class="card pad0">
            @for (l of q.lines; track l.variantId) { <div class="row item"><span class="grow">{{ name(l.name) }} × {{ l.qty }}</span><span class="num">{{ i.money(l.linePaise) }}</span></div> }
            @if (q.discountPaise) { <div class="row item off"><span class="grow">{{ i.t('coupon.off') }} <b>{{ q.coupon }}</b></span><span class="num">−{{ i.money(q.discountPaise) }}</span></div> }
            <div class="row line"><h2 class="grow">{{ i.t('cart.total') }}<br /><span class="small muted reg">{{ i.t('confirm.gst', { p: i.money(q.taxIncludedPaise) }) }}</span></h2>
              <hs-speak [text]="i.t('cart.total') + ', ' + i.t('say.rupees', { n: q.totalPaise / 100 })" /><span class="num sum">{{ i.money(q.totalPaise) }}</span></div>
          </div>
          @if (shop.couponsOn()) {
            @if (q.coupon) { <div class="card row"><hs-icon name="check" [size]="24" class="ok" /><b class="grow">{{ i.t('coupon.ok', { c: q.coupon, p: i.money(q.discountPaise) }) }}</b><button type="button" class="btn quiet" [disabled]="busy()" (click)="code.set(''); load()">{{ i.t('coupon.remove') }}</button></div> }
            @else if (typing()) { <form class="card stack" (ngSubmit)="use()"><label class="field"><span>{{ i.t('coupon.code') }}</span><input name="code" autocapitalize="characters" autocomplete="off" maxlength="15" [ngModel]="code()" (ngModelChange)="code.set($event.toUpperCase().trim()); no.set('')" /></label>@if (no()) { <p class="note bad" role="alert">{{ no() }}</p> }<button class="btn" [disabled]="busy() || code().length < 4">{{ i.t('coupon.use') }}</button></form> }
            @else { <button type="button" class="btn quiet" (click)="typing.set(true)">{{ i.t('coupon.have') }}</button> }
          }
          @if (q.subtotalPaise !== shop.total()) { <p class="note">{{ i.t('confirm.price_changed') }}</p> }
          @for (p of staged(); track $index) {
            <section class="card stack"><div class="row"><h2 class="grow">{{ i.t('confirm.stages') }}</h2><hs-speak [text]="stagesText(p)" /></div>
              @if (staged().length > 1 || q.parts.length > 1) { <b>{{ names(q, p.variantIds) }}</b> }
              @for (s of p.stages; track $index; let n = $index, last = $last) { <div class="row"><span class="step">{{ n + 1 }}</span><span class="grow">{{ i.t(n === 0 ? 'stage.first' : last ? 'stage.last' : 'stage.mid') }}</span><b class="num">{{ i.money(s.amountPaise) }}</b></div> }</section>
          }
          @if (staged().length < q.parts.length) { <div class="stack" role="radiogroup" [attr.aria-label]="i.t('confirm.pay')">
            <h2>{{ i.t('confirm.pay') }}</h2>
            @if (shop.cashAllowed()) {
              <button type="button" role="radio" class="card opt row" [class.on]="mode() === 'PAY_AFTER'" [attr.aria-checked]="mode() === 'PAY_AFTER'" (click)="mode.set('PAY_AFTER')"><hs-icon name="cash" [size]="26" /><span class="grow"><b>{{ i.t('confirm.after') }}</b><br /><span class="muted">{{ i.t('confirm.after_sub') }}</span></span></button>
            }
            <button type="button" role="radio" class="card opt row" [class.on]="mode() === 'ONLINE_PREPAID'" [attr.aria-checked]="mode() === 'ONLINE_PREPAID'" (click)="mode.set('ONLINE_PREPAID')"><hs-icon name="phone" [size]="26" /><span class="grow"><b>{{ i.t('confirm.online') }}</b><br /><span class="muted">{{ i.t('confirm.online_sub') }}</span></span></button>
          </div> }
          @if (now() && now() !== q.totalPaise) { <div class="card row nowpay"><h2 class="grow">{{ i.t('confirm.now') }}</h2><hs-speak [text]="i.t('confirm.now') + ', ' + i.t('say.rupees', { n: now() / 100 })" /><b class="num sum">{{ i.money(now()) }}</b></div> }
          @if (shop.cancelRule(); as r) { <p class="row muted rule"><span class="grow">{{ rule(r) }}</span><hs-speak [text]="rule(r)" /></p> }
        } @else if (failed()) {
          <button type="button" class="btn light block" (click)="load()">{{ i.t('common.retry') }}</button>
        } @else { <div class="card wait" aria-hidden="true"></div> }
      </div>
    </ion-content>
    <div class="dock"><div><button type="button" class="btn sun block" [disabled]="busy() || !quote()" (click)="book()">{{ i.t(now() ? 'confirm.pay_book' : 'confirm.book') }}</button></div></div>
  `,
  styles: `
    .off { color: var(--go); font-weight: 600; } .ok { color: var(--go); }
    .line { padding: 14px 16px; } .line hs-icon, .opt hs-icon { color: var(--brinjal); } .item { padding: 12px 16px; } .sum { font-size: 1.4em; } .reg { font-weight: 400; }
    .step { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: var(--brinjal-soft); color: var(--brinjal); font-weight: 600; } .nowpay { background: var(--turmeric-soft); }
    .opt { width: 100%; text-align: left; border-width: 2px; } .opt.on { border-color: var(--brinjal); background: var(--brinjal-soft); } .wait { height: 180px; background: var(--brinjal-soft); border: 0; }
  `,
})
export class ConfirmPage {
  protected readonly i = inject(I18n);
  protected readonly shop = inject(Shop);
  protected readonly quote = signal<Quote | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  protected readonly mode = signal<'PAY_AFTER' | 'ONLINE_PREPAID'>('PAY_AFTER');
  protected readonly typing = signal(false);
  protected readonly code = signal('');
  /** Why the code cannot be used. */
  protected readonly no = signal('');
  protected readonly staged = computed(() => this.quote()?.parts.filter((p) => p.stages) ?? []);
  /** Paid before anyone comes: the first part of long work, and everything else when paying online. */
  protected readonly now = computed(() => (this.quote()?.parts ?? []).reduce((a, p) => a + (p.stages ? p.stages[0].amountPaise : this.mode() === 'ONLINE_PREPAID' ? p.totalPaise : 0), 0));
  private readonly prefs = inject(Prefs);
  private readonly api = inject(Api);
  private readonly payment = inject(Pay);
  private readonly push = inject(Push);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);
  private readonly nav = inject(NavController);

  async ionViewWillEnter(): Promise<void> {
    if (!this.shop.address() || !this.shop.slot() || !this.shop.count()) return void this.nav.navigateRoot('/cart');
    if (!this.shop.cashAllowed()) this.mode.set('ONLINE_PREPAID');
    await this.load();
    const q = this.quote();
    if (q) this.voice.prompt(`${this.i.t('cart.total')}, ${this.i.t('say.rupees', { n: q.totalPaise / 100 })}`);
  }

  /** "Cancelling is free until 2 hours before. After that ₹50; once the worker has left, ₹100." */
  protected rule(r: { hours: number; latePaise: number; onTheWayPaise: number }): string {
    const parts = [r.latePaise ? this.i.t('confirm.cancel_late', { h: r.hours, p: this.i.money(r.latePaise) }) : '', r.onTheWayPaise ? this.i.t('confirm.cancel_way', { p: this.i.money(r.onTheWayPaise) }) : ''];
    return parts.filter(Boolean).join(' ');
  }

  protected names(q: Quote, variantIds: string[]): string {
    return q.lines.filter((l) => variantIds.includes(l.variantId)).map((l) => this.name(l.name)).join(', ');
  }

  protected stagesText(p: QuotePart): string {
    const last = p.stages!.length - 1;
    return p.stages!.map((s, n) => `${this.i.t(n === 0 ? 'stage.first' : n === last ? 'stage.last' : 'stage.mid')}, ${this.i.t('say.rupees', { n: s.amountPaise / 100 })}`).join('. ');
  }

  protected name(n: Record<string, string>): string {
    return n[this.prefs.lang()] ?? n['en'];
  }

  protected async load(): Promise<void> {
    this.quote.set(null);
    this.failed.set(false);
    try {
      this.quote.set(await this.api.quote(this.shop.address()!.id, this.shop.items(), this.shop.slot()!.start, this.code() || undefined));
    } catch (e) {
      if (this.code() && this.ui.errorCode(e).startsWith('coupon_')) return this.withoutCode(e);
      if (this.lost(this.ui.errorCode(e))) await this.nav.navigateBack('/book/slot');
      this.failed.set(true);
      this.ui.error(e);
    }
  }

  /** Tries the code. The price stays on screen until the answer is there. */
  protected async use(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.no.set('');
    try {
      const q = await this.api.quote(this.shop.address()!.id, this.shop.items(), this.shop.slot()!.start, this.code());
      this.quote.set(q);
      this.typing.set(false);
      this.voice.prompt(this.i.t('coupon.ok', { c: '', p: this.i.t('say.rupees', { n: q.discountPaise / 100 }) }));
    } catch (e) {
      const code = this.ui.errorCode(e);
      if (code.startsWith('coupon_')) this.no.set(this.i.t(`errors.${code}`));
      else this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  /** A code that has stopped working must not stop the booking. */
  private async withoutCode(e: unknown): Promise<void> {
    this.code.set('');
    this.ui.error(e);
    await this.load();
  }

  /** The chosen time cannot be had any more: choose again. */
  private lost(code: string): boolean {
    return ['slot_unavailable', 'slot_invalid', 'job_too_long'].includes(code);
  }

  protected async book(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const { order, payment } = await this.api.book({
        quoteId: this.quote()!.quoteId,
        addressId: this.shop.address()!.id,
        slotStart: this.shop.slot()!.start,
        paymentMode: this.mode(),
      });
      this.shop.clearBooking();
      void this.push.start(true); // now the person knows what the messages are for
      // The order exists now. If paying fails or is closed, its page offers "Pay now" again.
      if (payment) await this.payment.open(order.id, payment, this.i.t('app.name')).catch((e) => this.ui.error(e));
      else this.ui.show(this.i.t('confirm.booked'));
      await this.nav.navigateRoot(['/order', order.id]);
    } catch (e) {
      const code = this.ui.errorCode(e);
      if (this.lost(code)) await this.nav.navigateBack('/book/slot');
      else if (code.startsWith('quote_')) await this.load();
      else if (code.startsWith('coupon_')) return await this.withoutCode(e);
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
