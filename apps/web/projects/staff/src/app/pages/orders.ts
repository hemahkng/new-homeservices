import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Page } from '../core/page';
import { StatusPill } from '../shared/bits';

interface Row { id: string; orderNo: string; orgId: string; status: string; slotStart: string; slotEnd: string; totalPaise: number; paidPaise: number; channel: string; area: string; customer: string | null; vendor: string | null }
const GROUPS: Record<string, string> = {
  all: '',
  open: 'BOOKED,ESCALATED,ASSIGNED,ON_THE_WAY,ARRIVED,IN_PROGRESS',
  ESCALATED: 'ESCALATED',
  unpaid: 'PENDING_PAYMENT,COMPLETED',
  finished: 'PAID,CLOSED',
  stopped: 'CANCELLED,NO_SHOW',
};

@Component({
  imports: [FormsModule, RouterLink, StatusPill],
  template: `
    <div class="page">
      <div class="head"><h1>{{ i.t('menu.orders') }}</h1>
        <input type="search" class="find" [placeholder]="i.t('orders.find')" [attr.aria-label]="i.t('orders.find')" [ngModel]="q()" (ngModelChange)="q.set($event); reload()" />
        <input type="date" class="find" [attr.aria-label]="i.t('orders.day')" [ngModel]="day()" (ngModelChange)="day.set($event); reload()" />
      </div>
      <div class="tabs">@for (g of groups; track g) { <button type="button" [class.on]="group() === g" (click)="choose(g)">{{ i.t('orders.g_' + g) }}</button> } @if (one(); as s) { <button type="button" class="on" (click)="choose('all')">{{ i.t('status.' + s) }} ✕</button> }</div>
      <div class="tbl">
        <table><thead><tr><th>{{ i.t('orders.no') }}</th><th>{{ i.t('orders.time') }}</th><th>{{ i.t('orders.customer') }}</th><th>{{ i.t('orders.area') }}</th><th>{{ i.t('orders.vendor') }}</th><th>{{ i.t('orders.status') }}</th><th class="num">{{ i.t('orders.amount') }}</th></tr></thead>
          <tbody>@for (o of rows(); track o.id) {
            <tr class="link" (click)="open(o.id)"><td><a [routerLink]="['/orders', o.id]" (click)="$event.stopPropagation()">{{ o.orderNo }}</a></td><td>{{ when(o.slotStart) }}<br /><span class="muted small">{{ i.slot(o.slotStart, o.slotEnd) }}</span></td><td>{{ o.customer ?? '—' }}</td><td>{{ o.area }}</td><td>{{ o.vendor ?? '—' }}</td><td><of-status [status]="o.status" /></td><td class="num">{{ i.money(o.totalPaise) }}</td></tr>
          } </tbody></table>
        @if (rows() && !rows()!.length) { <p class="none">{{ i.t('orders.none') }}</p> }
      </div>
    </div>
  `,
  styles: `.find { min-height: 40px; padding: 6px 12px; border: 1px solid var(--edge); border-radius: 8px; background: #fff; } input[type='search'] { width: 260px; }`,
})
export class OrdersPage extends Page {
  protected readonly groups = Object.keys(GROUPS);
  protected readonly rows = signal<Row[] | null>(null);
  protected readonly q = signal('');
  protected readonly day = signal('');
  protected readonly group = signal('all');
  /** A single status chosen on the first page. */
  protected readonly one = signal<string | null>(null);
  private readonly router = inject(Router);
  private asked = 0;
  constructor() {
    super();
    const p = inject(ActivatedRoute).snapshot.queryParams;
    if (p['day'] === 'today') this.day.set(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10));
    if (p['status']) {
      if (GROUPS[p['status']]) this.group.set(p['status']);
      else {
        this.group.set('');
        this.one.set(p['status']);
      }
    }
    this.every(15000, () => this.load());
  }
  protected choose(g: string): void {
    this.group.set(g);
    this.one.set(null);
    this.reload();
  }
  protected reload(): void {
    void this.load().catch((e) => this.ui.error(e));
  }
  private async load(): Promise<void> {
    const n = ++this.asked;
    const rows = await this.office.get<Row[]>('orders', { status: this.one() ?? GROUPS[this.group()], q: this.q(), day: this.day() });
    if (n === this.asked) this.rows.set(rows); // a slow old answer never replaces a newer one
  }
  protected open(id: string): void {
    void this.router.navigate(['/orders', id]);
  }
}
