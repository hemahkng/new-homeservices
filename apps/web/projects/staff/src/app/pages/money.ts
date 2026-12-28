import { Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Page } from '../core/page';
import { Dialog } from '../shared/bits';

type Balances = Record<'gatewayPaise' | 'vendorPayablePaise' | 'vendorCashHeldPaise' | 'orgCommissionPaise' | 'hqPayablePaise' | 'refundsDuePaise' | 'customerReceivablePaise' | 'unearnedAdvancesPaise', number>;
const LINES = ['gatewayPaise', 'orgCommissionPaise', 'hqPayablePaise', 'vendorPayablePaise', 'vendorCashHeldPaise', 'refundsDuePaise', 'customerReceivablePaise', 'unearnedAdvancesPaise'] as const;
interface VendorRow { membershipId: string; name: string; earnedPaise: number; cashPaise: number; balancePaise: number }
interface OrderRow { orderId: string; orderNo: string; customer: string | null; balancePaise: number; onlinePaise: number }
interface Settlement { duePaise: number; overduePaise: number; waitingPaise: number; dueDays: number; shareModel: string; sharePct: number }
interface Transfer {
  id: string; orgId: string; org: string; party: 'VENDOR' | 'CUSTOMER' | 'HQ'; direction: 'OUT' | 'IN'; amountPaise: number; method: string; reference: string | null; paidOn: string;
  status: string; reason: string | null; note: string | null; by: string | null; createdAt: string; vendor: string | null; orderId: string | null; orderNo: string | null;
}
/** The payment being written down. */
interface Draft { id: string; party: 'VENDOR' | 'CUSTOMER' | 'HQ'; direction: 'OUT' | 'IN'; name: string; maxPaise: number; membershipId?: string; orderId?: string }
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

/** Balances, writing down money that was paid or received, and refunds through Razorpay. Everything else is paid outside the app. */
@Component({
  imports: [FormsModule, RouterLink, Dialog],
  template: `
    <div class="page"><h1>{{ i.t('menu.money') }}</h1>
      @if (waiting().length) {
        <section class="stack"><h2>{{ i.t(settles() ? 'money.confirm' : 'money.sent_hq') }}</h2>
          @for (t of waiting(); track t.id) {
            <div class="card row wrapx"><div class="grow"><b class="num big">{{ i.money(t.amountPaise) }}</b> <b>{{ t.org }}</b><br /><span class="muted">{{ i.t('pay.' + t.method) }} {{ t.reference }} · {{ day(t.paidOn) }} · {{ t.by }}</span></div>
              @if (settles()) { <button type="button" class="btn danger" [disabled]="busy()" (click)="ask(t, 'REJECT')">{{ i.t('money.not_got') }}</button><button type="button" class="btn" [disabled]="busy()" (click)="confirm(t)">{{ i.t('money.got') }}</button> }
              @else { <span class="pill wait">{{ i.t('tr.WAITING') }}</span> <button type="button" class="btn quiet" (click)="ask(t, 'REVERSE')">{{ i.t('money.undo') }}</button> }</div>
          }
          @if (settles()) { <p class="muted">{{ i.t('money.confirm_sub') }}</p> }
        </section>
      }
      @if (!office.orgId()) { <p class="note">{{ i.t('app.pick_branch') }}</p> } @else {
        @if (b(); as b) { <div class="grid2">@for (k of lines; track k) { <div class="card fig" [class.hot]="hot(k, b[k])"><span>{{ i.t('money.' + k) }}</span><b class="num">{{ i.money(b[k]) }}</b><span class="muted small">{{ i.t('money.' + k + '_sub') }}</span></div> }</div> }
        @if (s(); as s) { @if (s.shareModel !== 'HQ_OWNED') {
          <section class="card row wrapx"><div class="grow"><h2>{{ i.t('money.hq') }}</h2><span class="muted">{{ i.t('br.' + s.shareModel, { n: s.sharePct }) }} · {{ i.t('money.days', { n: s.dueDays }) }}</span>
              @if (s.overduePaise > 0) { <br /><b class="late">{{ i.t('money.overdue', { p: i.money(s.overduePaise) }) }}</b> }</div>
            <b class="num big">{{ i.money(s.duePaise) }}</b>
            @if (may() && s.duePaise - s.waitingPaise > 0) { <button type="button" class="btn" (click)="open({ party: 'HQ', direction: 'OUT', name: i.t('app.hq'), maxPaise: s.duePaise - s.waitingPaise })">{{ i.t(settles() ? 'money.we_got' : 'money.we_paid') }}</button> }</section>
        } }
        <section class="stack"><h2>{{ i.t('money.vendors') }}</h2>
          <div class="tbl"><table><thead><tr><th>{{ i.t('login.name') }}</th><th class="num">{{ i.t('money.earned') }}</th><th class="num">{{ i.t('money.cash') }}</th><th class="num">{{ i.t('money.balance') }}</th><th></th></tr></thead><tbody>
            @for (v of vendors(); track v.membershipId) { <tr><td>@if (office.can('vendor.view')) { <a [routerLink]="['/vendors', v.membershipId]">{{ v.name }}</a> } @else { {{ v.name }} }</td><td class="num">{{ i.money(v.earnedPaise) }}</td><td class="num">{{ i.money(v.cashPaise) }}</td><td class="num"><span class="pill" [class.bad]="v.balancePaise < 0" [class.go]="v.balancePaise > 0">{{ i.t(v.balancePaise < 0 ? 'money.owes' : 'money.pay', { p: i.money(abs(v.balancePaise)) }) }}</span></td>
              <td class="end">@if (may() && v.balancePaise) { <button type="button" class="btn light" (click)="open({ party: 'VENDOR', direction: v.balancePaise > 0 ? 'OUT' : 'IN', name: v.name, maxPaise: abs(v.balancePaise), membershipId: v.membershipId })">{{ i.t(v.balancePaise > 0 ? 'money.we_paid' : 'money.we_got') }}</button> }</td></tr> }
          </tbody></table>@if (!vendors().length) { <p class="none">{{ i.t('money.none') }}</p> }</div></section>
        @if (orders().length) {
          <section class="stack"><h2>{{ i.t('money.customers') }}</h2>
            <div class="tbl"><table><tbody>@for (o of orders(); track o.orderId) { <tr><td><a [routerLink]="['/orders', o.orderId]">{{ o.orderNo }}</a></td><td>{{ o.customer }}</td><td class="num"><span class="pill bad">{{ i.t(o.balancePaise > 0 ? 'money.give_back' : 'money.owes', { p: i.money(abs(o.balancePaise)) }) }}</span></td>
              <td class="end">@if (may() && o.onlinePaise >= 100) { <button type="button" class="btn" (click)="refund.set({ id: newId(), o })">{{ i.t('money.refund') }}</button> } @if (may()) { <button type="button" class="btn light" (click)="open({ party: 'CUSTOMER', direction: o.balancePaise > 0 ? 'OUT' : 'IN', name: o.customer ?? o.orderNo, maxPaise: abs(o.balancePaise), orderId: o.orderId })">{{ i.t(o.balancePaise > 0 ? 'money.we_paid' : 'money.we_got') }}</button> }</td></tr> }</tbody></table></div></section>
        }
        <section class="stack"><h2>{{ i.t('money.history') }}</h2>
          <div class="tbl"><table><thead><tr><th>{{ i.t('money.date') }}</th><th>{{ i.t('money.whom') }}</th><th>{{ i.t('money.ref') }}</th><th class="num">{{ i.t('orders.amount') }}</th><th></th></tr></thead><tbody>
            @for (t of history(); track t.id) { <tr [class.off]="t.status === 'REVERSED' || t.status === 'REJECTED'"><td>{{ day(t.paidOn) }}<br /><span class="muted small">{{ t.by }}</span></td><td><b>{{ t.party === 'HQ' ? i.t('app.hq') : (t.vendor ?? t.orderNo) }}</b><br /><span class="muted small">{{ i.t(t.direction === 'OUT' ? 'money.out' : 'money.in') }}</span></td><td>{{ i.t('pay.' + t.method) }} {{ t.reference }}@if (t.note) { <br /><span class="muted small">{{ t.note }}</span> }</td><td class="num">{{ t.direction === 'OUT' ? '−' : '+' }}{{ i.money(t.amountPaise) }}</td>
              <td class="end">@if (t.status !== 'DONE') { <span class="pill" [class.wait]="t.status === 'WAITING' || t.status === 'SENDING'">{{ i.t('tr.' + t.status) }}</span>@if (t.reason) { <br /><span class="muted small">{{ t.reason }}</span> } @if (t.status === 'SENDING' && may()) { <button type="button" class="btn quiet" [disabled]="busy()" (click)="retry(t)">{{ i.t('money.again') }}</button> } } @else if (may() && t.method !== 'GATEWAY' && (t.party !== 'HQ' || settles())) { <button type="button" class="btn quiet" (click)="ask(t, 'REVERSE')">{{ i.t('money.undo') }}</button> }</td></tr> }
          </tbody></table>@if (!history().length) { <p class="none">{{ i.t('money.no_history') }}</p> }</div></section>
      }
      <of-dialog [open]="!!draft()" [title]="draft() ? i.t(draft()!.direction === 'OUT' && !(draft()!.party === 'HQ' && settles()) ? 'money.t_paid' : 'money.t_got', { n: draft()!.party === 'HQ' && settles() ? (office.org()?.name ?? '') : draft()!.name }) : ''" (closed)="draft.set(null)">
        @if (draft(); as d) {
          <form class="stack" (ngSubmit)="save()"><p class="note">{{ i.t(d.direction === 'OUT' && !(d.party === 'HQ' && settles()) ? 'money.first_pay' : 'money.first_got') }}</p>
            @if (d.party === 'VENDOR' && d.direction === 'OUT' && office.can('pii.view', office.orgId())) {
              @if (account(); as a) { <p class="card acc"><b>{{ a.account }}</b>@if (a.ifsc) { <span>IFSC {{ a.ifsc }}</span> }<span class="muted">{{ a.holder }}</span></p> } @else { <button type="button" class="btn light" [disabled]="busy()" (click)="showAccount(d.membershipId!)">{{ i.t('money.where') }}</button> }
            }
            <div class="grid2">
              <label class="field"><span>{{ i.t('money.amount') }}</span><input type="number" name="amt" step="0.01" min="0" [(ngModel)]="amount" /><span class="muted small">{{ i.t('money.most', { p: i.money(d.maxPaise) }) }}</span></label>
              <label class="field"><span>{{ i.t('money.how') }}</span><select name="how" [(ngModel)]="method">@for (m of ['UPI', 'BANK', 'CASH']; track m) { <option [value]="m">{{ i.t('pay.' + m) }}</option> }</select></label>
              @if (method() !== 'CASH') { <label class="field"><span>{{ i.t('money.ref') }}</span><input name="ref" maxlength="40" autocomplete="off" [(ngModel)]="reference" /></label> }
              <label class="field"><span>{{ i.t('money.date') }}</span><input type="date" name="on" [max]="max" [(ngModel)]="paidOn" /></label>
            </div>
            <label class="field"><span>{{ i.t('money.note') }}</span><input name="note" maxlength="300" [(ngModel)]="note" /></label>
            <div class="row"><button type="button" class="btn quiet" (click)="draft.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || !ok()">{{ i.t('common.save') }}</button></div></form>
        }
      </of-dialog>
      <of-dialog [open]="!!refund()" [title]="i.t('money.refund')" (closed)="refund.set(null)">
        @if (refund(); as r) { <p>{{ r.o.orderNo }} · {{ r.o.customer }}<br /><b class="num big">{{ i.money(r.o.onlinePaise) }}</b></p><p class="note">{{ i.t('money.refund_sub') }}</p>
          <div class="row"><button type="button" class="btn quiet" (click)="refund.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button type="button" class="btn" [disabled]="busy()" (click)="sendRefund()">{{ i.t('money.refund_yes') }}</button></div> }
      </of-dialog>
      <of-dialog [open]="!!undo()" [title]="i.t(undo()?.how === 'REJECT' ? 'money.not_got' : 'money.undo_ask')" (closed)="undo.set(null)">
        <form class="stack" (ngSubmit)="doUndo()">@if (undo(); as u) { <p><b class="num">{{ i.money(u.t.amountPaise) }}</b> {{ u.t.reference }}</p> }
          <label class="field"><span>{{ i.t('common.reason') }}</span><input name="why" maxlength="300" [(ngModel)]="why" /></label>
          <div class="row"><button type="button" class="btn quiet" (click)="undo.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn danger" [disabled]="busy() || why().trim().length < 3">{{ i.t(undo()?.how === 'REJECT' ? 'money.not_got' : 'money.undo') }}</button></div></form>
      </of-dialog>
    </div>
  `,
  styles: `.fig { display: grid; gap: 2px; } .fig b { font-size: 25px; } .hot { border-color: var(--bad); } .hot b, .late { color: var(--bad); } .wrapx { flex-wrap: wrap; } .big { font-size: 22px; } .end { text-align: right; } .off td:not(.end) { opacity: 0.5; text-decoration: line-through; } .acc { display: grid; gap: 2px; background: var(--brinjal-soft); } .acc b { font-size: 19px; user-select: all; overflow-wrap: anywhere; }`,
})
export class MoneyPage extends Page {
  protected readonly lines = LINES;
  protected readonly abs = Math.abs;
  protected readonly max = today();
  protected readonly b = signal<Balances | null>(null);
  protected readonly s = signal<Settlement | null>(null);
  protected readonly vendors = signal<VendorRow[]>([]);
  protected readonly orders = signal<OrderRow[]>([]);
  protected readonly transfers = signal<Transfer[]>([]);
  protected readonly waiting = computed(() => this.transfers().filter((t) => t.status === 'WAITING'));
  protected readonly history = computed(() => this.transfers().filter((t) => t.status !== 'WAITING'));
  protected readonly may = computed(() => this.office.can('finance.manage', this.office.orgId()));
  protected readonly settles = computed(() => this.office.isHq() && this.office.can('finance.settle'));

  protected readonly draft = signal<Draft | null>(null);
  protected readonly amount = signal<number | null>(null);
  protected readonly method = signal('UPI');
  protected readonly reference = signal('');
  protected readonly paidOn = signal(today());
  protected readonly note = signal('');
  protected readonly account = signal<{ holder: string; account: string; ifsc: string | null } | null>(null);
  protected readonly undo = signal<{ t: Transfer; how: 'REJECT' | 'REVERSE' } | null>(null);
  protected readonly why = signal('');
  /** The id is made when the question opens: a second tap, or a second try, cannot refund twice. */
  protected readonly refund = signal<{ id: string; o: OrderRow } | null>(null);
  protected readonly newId = () => crypto.randomUUID();
  protected readonly ok = computed(() => {
    const p = this.paise(this.amount());
    return p > 0 && p <= (this.draft()?.maxPaise ?? 0) && !!this.paidOn() && this.paidOn() <= today() && (this.method() === 'CASH' || /^[A-Za-z0-9/-]{4,40}$/.test(this.reference().trim()));
  });

  constructor() {
    super();
    effect(() => {
      this.office.orgId();
      void this.act(() => this.load());
    });
    const t = setInterval(() => !document.hidden && !this.busy() && !this.draft() && void this.load().catch(() => undefined), 20000);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
  }
  private async load(): Promise<void> {
    const orgId = this.office.orgId();
    if (!orgId) return this.transfers.set(await this.office.get<Transfer[]>('finance/transfers', { status: 'WAITING' }));
    const [b, v, s, o, t] = await Promise.all([
      this.office.get<Balances>('finance/balances', { orgId }),
      this.office.get<VendorRow[]>('finance/vendors', { orgId }),
      this.office.get<Settlement>('finance/settlement', { orgId }),
      this.office.get<OrderRow[]>('finance/orders-due', { orgId }),
      this.office.get<Transfer[]>('finance/transfers', { orgId }),
    ]);
    this.b.set(b);
    this.vendors.set(v);
    this.s.set(s);
    this.orders.set(o);
    this.transfers.set(t);
  }
  protected hot(k: string, v: number): boolean {
    return v > 0 && (k === 'refundsDuePaise' || k === 'customerReceivablePaise');
  }
  protected day(ymd: string): string {
    return this.i.date(ymd + 'T06:30:00Z', { day: 'numeric', month: 'short' });
  }

  protected open(d: Omit<Draft, 'id'>): void {
    // The id is made here, once per form: a second tap cannot record the money twice.
    this.draft.set({ ...d, id: crypto.randomUUID() });
    this.amount.set(d.maxPaise / 100);
    this.method.set('UPI');
    this.reference.set('');
    this.note.set('');
    this.paidOn.set(today());
    this.account.set(null);
  }
  protected showAccount(membershipId: string): void {
    void this.act(async () => this.account.set(await this.office.send('POST', `finance/payout-account/${membershipId}`)));
  }
  protected save(): void {
    const { maxPaise: _, name: __, ...d } = this.draft()!;
    void this.act(async () => {
      await this.office.send('POST', 'finance/transfers', {
        ...d, orgId: this.office.orgId(), amountPaise: this.paise(this.amount()), method: this.method(),
        reference: this.method() === 'CASH' ? undefined : this.reference().trim(), paidOn: this.paidOn(), note: this.note().trim() || undefined,
      });
      this.draft.set(null);
      await this.load();
    }, 'common.saved');
  }
  protected sendRefund(): void {
    const { id, o } = this.refund()!;
    void this.act(async () => {
      const r = await this.office.send<{ status: string; reason?: string }>('POST', 'finance/refunds', { id, orgId: this.office.orgId(), orderId: o.orderId, amountPaise: o.onlinePaise });
      this.refund.set(null);
      this.tell(r);
      await this.load();
    });
  }
  protected retry(t: Transfer): void {
    void this.act(async () => {
      this.tell(await this.office.send<{ status: string; reason?: string }>('POST', `finance/refunds/${t.id}/retry`));
      await this.load();
    });
  }
  private tell(r: { status: string; reason?: string }): void {
    if (r.status === 'DONE') this.ui.show(this.i.t('money.refunded'));
    else this.ui.show(r.status === 'SENDING' ? this.i.t('money.no_answer') : `${this.i.t('money.refused')} ${r.reason ?? ''}`, true);
  }
  protected confirm(t: Transfer): void {
    void this.act(async () => {
      await this.office.send('POST', `finance/transfers/${t.id}/decision`, { approve: true });
      await this.load();
    }, 'common.saved');
  }
  protected ask(t: Transfer, how: 'REJECT' | 'REVERSE'): void {
    this.why.set('');
    this.undo.set({ t, how });
  }
  protected doUndo(): void {
    const { t, how } = this.undo()!;
    const reason = this.why().trim();
    void this.act(async () => {
      if (how === 'REJECT') await this.office.send('POST', `finance/transfers/${t.id}/decision`, { approve: false, reason });
      else await this.office.send('POST', `finance/transfers/${t.id}/reverse`, { reason });
      this.undo.set(null);
      await this.load();
    }, 'common.saved');
  }
}
