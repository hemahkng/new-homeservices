import { Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Page } from '../core/page';

interface Entry { id: string; at: string; who: string | null; org: string | null; action: string; entity: string; entityId: string; before: any; after: any; reason: string | null }
const ACTIONS = ['COUPON_CREATED', 'COUPON_STOPPED', 'COUPON_STARTED', 'AREA_CHANGED', 'PAPER_EXPIRY_SET', 'PII_VIEWED', 'KYC_DOCUMENT_VIEWED', 'ORDER_OVERRIDDEN', 'ORDER_OVERRIDE_REJECTED', 'PRICE_CHANGED', 'SETTING_CHANGED', 'VENDOR_APPROVED', 'VENDOR_PAPERS_REJECTED', 'VENDOR_PAYOUT_CHANGED', 'STAFF_ADDED', 'STAFF_REMOVED', 'ORG_CREATED', 'ORG_STATUS_CHANGED', 'PAYMENT_ACCOUNT_CHANGED', 'MONEY_RECORDED', 'MONEY_REVERSED', 'SETTLEMENT_CONFIRMED', 'SETTLEMENT_REJECTED', 'PAYOUT_ACCOUNT_VIEWED', 'SHARE_CHANGED', 'CATALOG_ADDED', 'CATALOG_CHANGED', 'COMMISSION_CHANGED', 'COMPLAINT_OPENED', 'COMPLAINT_RESOLVED', 'FEE_WAIVED', 'VENDOR_BLOCKED', 'VENDOR_UNBLOCKED', 'BILL_DETAILS_CHANGED'];

@Component({
  imports: [FormsModule],
  template: `
    <div class="page"><div class="head"><h1>{{ i.t('menu.activity') }}</h1><label class="field"><span>{{ i.t('act.show') }}</span><select [ngModel]="action()" (ngModelChange)="action.set($event); reload()"><option value="">{{ i.t('act.all') }}</option>@for (a of actions; track a) { <option [value]="a">{{ i.t('act.' + a) }}</option> }</select></label></div>
      <div class="tbl"><table><thead><tr><th>{{ i.t('orders.time') }}</th><th>{{ i.t('act.who') }}</th><th>{{ i.t('act.what') }}</th><th>{{ i.t('act.detail') }}</th><th>{{ i.t('app.branch') }}</th></tr></thead><tbody>
        @for (e of list(); track e.id) { <tr><td class="nowrap">{{ time(e.at) }}</td><td>{{ e.who ?? '—' }}</td><td><b>{{ i.t('act.' + e.action) }}</b></td><td>{{ detail(e) }}@if (e.reason) { @if (detail(e)) { <br /> }<span class="muted">{{ e.reason }}</span> }</td><td>{{ e.org ?? i.t('app.hq') }}</td></tr> }
      </tbody></table>@if (list() && !list()!.length) { <p class="none">{{ i.t('act.none') }}</p> }</div></div>
  `,
  styles: `.nowrap { white-space: nowrap; }`,
})
export class ActivityPage extends Page {
  protected readonly actions = ACTIONS;
  protected readonly action = signal('');
  protected readonly list = signal<Entry[] | null>(null);
  constructor() {
    super();
    this.reload();
  }
  protected reload(): void {
    void this.act(async () => this.list.set(await this.office.get<Entry[]>('activity', { action: this.action() })));
  }
  /** The change in a few words; money in rupees. */
  protected detail(e: Entry): string {
    const b = e.before ?? {};
    const a = e.after ?? {};
    switch (e.action) {
      case 'ORDER_OVERRIDDEN': return `${this.i.money(b.totalPaise)} → ${this.i.money(a.totalPaise)}`;
      case 'PRICE_CHANGED': return `${e.entityId}: ${this.i.money(b.pricePaise)} → ${this.i.money(a.pricePaise)}${a.active === false ? ' ✕' : ''}`;
      case 'ORG_STATUS_CHANGED': return `${this.i.t('org.' + b.status)} → ${this.i.t('org.' + a.status)}`;
      case 'STAFF_ADDED': return this.i.t('role.' + a.roleKey);
      case 'STAFF_REMOVED': return this.i.t('role.' + b.roleKey);
      case 'SETTING_CHANGED': return this.i.t('feat.' + e.entityId);
      case 'KYC_DOCUMENT_VIEWED': return this.i.t('doc.' + a.type);
      case 'VENDOR_PAYOUT_CHANGED': return `${a.kind} ${a.hint}`;
      case 'PAYMENT_ACCOUNT_CHANGED': return a.keyId;
      case 'MONEY_RECORDED': case 'MONEY_REVERSED': case 'SETTLEMENT_CONFIRMED': case 'SETTLEMENT_REJECTED': return `${this.i.t('tr.' + a.party)}: ${a.direction === 'OUT' ? '−' : '+'}${this.i.money(a.amountPaise)} ${a.reference ?? ''}`;
      case 'COMPLAINT_OPENED': case 'COMPLAINT_RESOLVED': return `${a.orderNo}: ${this.i.t('wrong.' + a.kind)}`;
      case 'FEE_WAIVED': return `${a.orderNo}: ${this.i.money(a.feePaise)}`;
      case 'BILL_DETAILS_CHANGED': return `${a.legalName} ${a.gstin ?? ''}`;
      case 'PAYOUT_ACCOUNT_VIEWED': return `${a.kind} ${a.hint}`;
      case 'SHARE_CHANGED': return `${b.sharePct}% → ${a.sharePct}%`;
      case 'CATALOG_CHANGED': return `${a.name}${a.basePricePaise ? ` ${this.i.money(b.basePricePaise)} → ${this.i.money(a.basePricePaise)}` : ''}${a.active ? '' : ' ✕'}`;
      case 'COMMISSION_CHANGED': { const show = (r: any) => (r.value === undefined ? '—' : r.type === 'FLAT' ? this.i.money(r.value) : `${r.value}%`); return `${show(b)} → ${show(a)}`; }
      case 'CATALOG_ADDED': case 'ORG_CREATED': return a.name;
      default: return '';
    }
  }
}
