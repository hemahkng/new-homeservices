import { Component, computed, effect, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { openFile } from '@hs/web';
import { Page } from '../core/page';

interface Gst { gstin: string | null; docs: { id: string; kind: string; number: string; date: string; orderNo: string; buyer: string | null; taxed: boolean; against: string | null; taxablePaise: number; taxPaise: number; totalPaise: number }[]; rates: { sac: string; rate: number; taxablePaise: number; taxPaise: number; totalPaise: number }[]; taxablePaise: number; taxPaise: number; totalPaise: number; untaxedPaise: number }
interface Settle { openPaise: number; sharePaise: number; paidPaise: number; closePaise: number; otherPaise: number; orders: { orderNo: string; date: string; basePaise: number; commissionPaise: number; sharePaise: number; fee: boolean }[]; payments: { paidOn: string; method: string; reference: string | null; amountPaise: number }[] }
interface Tds { ratePct: number; freePaise: number; vendors: { membershipId: string; name: string | null; jobs: number; grossPaise: number; earnedPaise: number; over: boolean; taxPaise: number }[] }
const now = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
const taxYear = Number(now.slice(0, 4)) - (Number(now.slice(5)) < 4 ? 1 : 0);

/** What the accountant asks for every month, on screen and as a file. */
@Component({
  imports: [FormsModule],
  template: `
    <div class="page"><h1>{{ i.t('menu.reports') }}</h1>
      @if (!office.orgId()) { <p class="note">{{ i.t('app.pick_branch') }}</p> } @else {
        <div class="row wrapx"><div class="tabs">@for (k of kinds(); track k) { <button type="button" [class.on]="kind() === k" (click)="kind.set(k)">{{ i.t('rep.' + k) }}</button> }</div><span class="grow"></span>
          @if (kind() === 'tds') { <select class="pickx" [attr.aria-label]="i.t('rep.year')" name="y" [ngModel]="year()" (ngModelChange)="year.set($event)">@for (y of years; track y) { <option [ngValue]="y">{{ i.t('rep.fy', { a: y, b: (y + 1) % 100 }) }}</option> }</select> }
          @else { <input class="pickx" type="month" [attr.aria-label]="i.t('rep.month')" name="m" [max]="now" [ngModel]="month()" (ngModelChange)="$event && month.set($event)" /> }
          <button type="button" class="btn" [disabled]="busy()" (click)="save()">{{ i.t(kind() === 'settlement' ? 'rep.pdf' : 'rep.csv') }}</button></div>
        @if (kind() === 'gst' && gst(); as g) {
          @if (!g.gstin) { <p class="note">{{ i.t('rep.no_gst') }}</p> }
          <div class="grid2"><div class="card fig"><span>{{ i.t('rep.taxable') }}</span><b class="num">{{ i.money(g.taxablePaise) }}</b></div><div class="card fig"><span>CGST</span><b class="num">{{ i.money(g.taxPaise / 2) }}</b></div><div class="card fig"><span>SGST</span><b class="num">{{ i.money(g.taxPaise / 2) }}</b></div><div class="card fig"><span>{{ i.t('rep.with_tax') }}</span><b class="num">{{ i.money(g.totalPaise) }}</b></div>@if (g.untaxedPaise) { <div class="card fig"><span>{{ i.t('rep.untaxed') }}</span><b class="num">{{ i.money(g.untaxedPaise) }}</b></div> }</div>
          @if (g.rates.length) { <section class="stack"><h2>{{ i.t('rep.per_rate') }}</h2><div class="tbl"><table><thead><tr><th>SAC</th><th class="num">GST</th><th class="num">{{ i.t('rep.taxable') }}</th><th class="num">{{ i.t('rep.tax') }}</th><th class="num">{{ i.t('order.total') }}</th></tr></thead><tbody>@for (r of g.rates; track r.sac + r.rate) { <tr><td>{{ r.sac }}</td><td class="num">{{ r.rate }}%</td><td class="num">{{ i.money(r.taxablePaise) }}</td><td class="num">{{ i.money(r.taxPaise) }}</td><td class="num">{{ i.money(r.totalPaise) }}</td></tr> }</tbody></table></div></section> }
          <section class="stack"><h2>{{ i.t('rep.bills', { n: g.docs.length }) }}</h2><div class="tbl"><table><thead><tr><th>{{ i.t('rep.number') }}</th><th>{{ i.t('money.date') }}</th><th>{{ i.t('rep.buyer') }}</th><th class="num">{{ i.t('rep.taxable') }}</th><th class="num">{{ i.t('rep.tax') }}</th><th class="num">{{ i.t('order.total') }}</th></tr></thead><tbody>
            @for (d of g.docs; track d.id) { <tr><td><span class="mono">{{ d.number }}</span><br /><span class="muted small">{{ i.t('bill.' + d.kind) }}@if (d.against) { → {{ d.against }} }</span></td><td>{{ d.date }}</td><td>{{ d.buyer }}<br /><span class="muted small">{{ d.orderNo }}</span></td><td class="num">{{ d.taxed ? i.money(d.taxablePaise) : '—' }}</td><td class="num">{{ d.taxed ? i.money(d.taxPaise) : '—' }}</td><td class="num">{{ i.money(d.totalPaise) }}</td></tr> }</tbody></table>@if (!g.docs.length) { <p class="none">{{ i.t('rep.none') }}</p> }</div></section>
        }
        @if (kind() === 'settlement' && settle(); as s) {
          <section class="card sums"><span>{{ i.t('rep.open') }}</span><b class="num">{{ i.money(s.openPaise) }}</b><span>{{ i.t('rep.share') }}</span><b class="num">{{ i.money(s.sharePaise) }}</b><span>{{ i.t('rep.paid') }}</span><b class="num">− {{ i.money(s.paidPaise) }}</b><span class="last">{{ i.t('rep.close') }}</span><b class="num last">{{ i.money(s.closePaise) }}</b></section>
          <section class="stack"><h2>{{ i.t('rep.per_job') }}</h2><div class="tbl"><table><thead><tr><th>{{ i.t('rep.number') }}</th><th>{{ i.t('money.date') }}</th><th class="num">{{ i.t('order.total') }}</th><th class="num">{{ i.t('today.commission') }}</th><th class="num">{{ i.t('today.hq') }}</th></tr></thead><tbody>
            @for (o of s.orders; track o.orderNo) { <tr><td class="mono">{{ o.orderNo }}</td><td>{{ o.date }}</td><td class="num">{{ i.money(o.basePaise) }} @if (o.fee) { <span class="muted small">{{ i.t('rep.fee') }}</span> }</td><td class="num">{{ o.fee ? '—' : i.money(o.commissionPaise) }}</td><td class="num">{{ i.money(o.sharePaise) }}</td></tr> }
            @if (s.otherPaise) { <tr><td colspan="4">{{ i.t('rep.later') }}</td><td class="num">{{ i.money(s.otherPaise) }}</td></tr> }</tbody></table>@if (!s.orders.length && !s.otherPaise) { <p class="none">{{ i.t('rep.none') }}</p> }</div></section>
          @if (s.payments.length) { <section class="stack"><h2>{{ i.t('rep.payments') }}</h2><div class="tbl"><table><tbody>@for (p of s.payments; track $index) { <tr><td>{{ p.paidOn }}</td><td>{{ i.t('pay.' + p.method) }} {{ p.reference }}</td><td class="num">{{ i.money(p.amountPaise) }}</td></tr> }</tbody></table></div></section> }
        }
        @if (kind() === 'tds' && tds(); as t) {
          <p class="note">{{ i.t('rep.tds_note', { r: t.ratePct, p: i.money(t.freePaise) }) }}</p>
          <div class="tbl"><table><thead><tr><th>{{ i.t('login.name') }}</th><th class="num">{{ i.t('rep.jobs') }}</th><th class="num">{{ i.t('rep.gross') }}</th><th class="num">{{ i.t('money.earned') }}</th><th class="num">{{ i.t('rep.tds_tax') }}</th></tr></thead><tbody>@for (v of t.vendors; track v.membershipId) { <tr><td>{{ v.name }}</td><td class="num">{{ v.jobs }}</td><td class="num">{{ i.money(v.grossPaise) }}</td><td class="num">{{ i.money(v.earnedPaise) }}</td><td class="num">{{ v.over ? i.money(v.taxPaise) : i.t('rep.under') }}</td></tr> }</tbody></table>@if (!t.vendors.length) { <p class="none">{{ i.t('rep.none') }}</p> }</div>
        }
      }
    </div>
  `,
  styles: `.wrapx { flex-wrap: wrap; } .fig { display: grid; } .fig b { font-size: 22px; } .pickx { min-height: 42px; padding: 4px 12px; border: 1px solid var(--edge); border-radius: 8px; background: #fff; font: inherit; } .sums { display: grid; grid-template-columns: 1fr auto; gap: 8px 20px; max-width: 520px; } .last { border-top: 2px solid var(--brinjal); padding-top: 8px; font-size: 18px; font-weight: 600; }`,
})
export class ReportsPage extends Page {
  protected readonly now = now;
  protected readonly years = [0, 1, 2].map((n) => taxYear - n);
  /** Head office's own branches owe nobody a share. */
  protected readonly kinds = computed(() => (this.office.org()?.type === 'HQ_OWNED' ? (['gst', 'tds'] as const) : (['gst', 'settlement', 'tds'] as const)));
  protected readonly kind = signal<'gst' | 'settlement' | 'tds'>('gst');
  protected readonly month = signal(now);
  protected readonly year = signal(taxYear);
  protected readonly gst = signal<Gst | null>(null);
  protected readonly settle = signal<Settle | null>(null);
  protected readonly tds = signal<Tds | null>(null);
  private asked = 0;
  constructor() {
    super();
    effect(() => {
      const [orgId, kind, month, year] = [this.office.orgId(), this.kind(), this.month(), this.year()];
      if (orgId) untracked(() => void this.load(orgId, kind, month, year).catch((e) => this.ui.error(e)));
    });
  }
  private async load(orgId: string, kind: string, month: string, year: number): Promise<void> {
    const n = ++this.asked;
    const r = await this.office.get<unknown>(`reports/${kind}`, kind === 'tds' ? { orgId, year } : { orgId, month });
    if (n === this.asked) (kind === 'gst' ? this.gst : kind === 'tds' ? this.tds : this.settle).set(r as never);
  }
  protected save(): void {
    void this.act(async () => {
      const k = this.kind();
      const when = k === 'tds' ? `year=${this.year()}` : `month=${this.month()}`;
      const ext = k === 'settlement' ? 'pdf' : 'csv';
      const data = await this.office.file(`reports/${k}.${ext}?orgId=${this.office.orgId()}&${when}`);
      await openFile(data, `${k}-${this.office.org()?.code}-${k === 'tds' ? this.year() : this.month()}.${ext}`); // a phone has no download folder: its share sheet opens
    });
  }
}
