import { Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { OrderStatus } from '@hs/shared';
import { Art, Icon } from '@hs/web';
import { Page } from '../core/page';
import { StatusPill } from '../shared/bits';

interface Row { id: string; orderNo: string; status: string; slotStart: string; totalPaise: number; area: string; customer: string | null; vendor: string | null }
interface Dash {
  byStatus: Record<string, number>;
  attention: { escalated: number; late: number; approvals: number; leads: number; vendors: number; unpaidClaims: number; moves: number; papers: number; settlements: number; complaints: number; urgent: number };
  money: { jobs: number; totalPaise: number; commissionPaise: number; hqSharePaise: number } | null;
}
const FLOW: OrderStatus[] = ['PENDING_PAYMENT', 'BOOKED', 'ESCALATED', 'ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'PAID', 'CANCELLED', 'NO_SHOW'];

/** The day's money for those who may see it, what needs a person, then how the day is going. */
@Component({
  imports: [Art, RouterLink, Icon, StatusPill],
  template: `
    <div class="page">
      <section class="hello"><div class="txt"><p class="muted">{{ i.date(now, { weekday: 'long', day: 'numeric', month: 'long' }) }}</p><h1>{{ i.t('menu.today') }}</h1>
        <div class="row">@if (office.can('order.create')) { <a class="btn" routerLink="/book"><hs-icon name="booking" [size]="20" />{{ i.t('menu.book') }}</a> }<a class="btn light" routerLink="/orders"><hs-icon name="list" [size]="20" />{{ i.t('menu.orders') }}</a></div></div>
        <div class="shots" aria-hidden="true"><hs-art name="hero" [fill]="true" [now]="true" /><hs-art name="plumbing" [fill]="true" [now]="true" /><hs-art name="clean" [fill]="true" [now]="true" /></div></section>
      @if (d(); as d) {
        @if (d.money; as m) {
          <section class="stack"><h2>{{ i.t('today.money') }}</h2>
            <div class="figs">
              <div class="card fig"><span class="ic s"><hs-icon name="chart" [size]="22" /></span><span>{{ i.t('today.sales') }}</span><b class="num">{{ i.money(m.totalPaise) }}</b></div>
              <div class="card fig"><span class="ic g"><hs-icon name="check" [size]="22" /></span><span>{{ i.t('today.finished') }}</span><b class="num">{{ m.jobs }}</b></div>
              <div class="card fig"><span class="ic a"><hs-icon name="cash" [size]="22" /></span><span>{{ i.t('today.commission') }}</span><b class="num">{{ i.money(m.commissionPaise) }}</b></div>
              <div class="card fig"><span class="ic p"><hs-icon name="bank" [size]="22" /></span><span>{{ i.t('today.hq') }}</span><b class="num">{{ i.money(m.hqSharePaise) }}</b></div>
            </div>
            @if (split(); as p) { <div class="card stack"><span class="muted">{{ i.t('today.split') }}</span><div class="split" aria-hidden="true">@for (x of p; track x.key) { <i [class]="x.key" [style.flex-grow]="x.paise" [title]="i.t(x.text) + ': ' + i.money(x.paise)"></i> }</div><div class="legend">@for (x of p; track x.key) { <span><i [class]="x.key"></i>{{ i.t(x.text) }} <b class="num">{{ i.money(x.paise) }}</b></span> }</div></div> }
          </section>
        }
        <section class="stack"><h2>{{ i.t('today.needs') }}</h2>
          <div class="grid2">
            @for (n of needs(); track n.key) {
              <a class="card row need" [class.hot]="n.n && n.hot" [routerLink]="n.to" [queryParams]="n.q"><span class="ic"><hs-icon [name]="n.icon" [size]="22" /></span><span class="grow">{{ i.t('today.' + n.key) }}</span><b class="num">{{ n.n }}</b></a>
            }
          </div>
          @if (calm()) { <p class="muted">{{ i.t('today.calm') }}</p> }
        </section>
        <div class="charts">
          <section class="card stack"><h2>{{ i.t('today.days') }}</h2>
            @if (days().length) { <div class="bars">@for (x of days(); track x.ymd) { <a class="bar" [class.on]="x.today" [title]="x.name + ': ' + x.n" routerLink="/orders"><span class="val num">{{ x.n || '' }}</span><i [style.height.%]="x.part"></i><span class="d">{{ x.name }}</span></a> }</div> }
          </section>
          <section class="card stack"><h2>{{ i.t('today.jobs') }}</h2>
            @for (s of flow(); track s) { <a class="line" routerLink="/orders" [queryParams]="{ day: 'today', status: s }"><of-status [status]="s" /><span class="rail"><i [style.width.%]="(d.byStatus[s] / most()) * 100"></i></span><b class="num">{{ d.byStatus[s] }}</b></a> } @empty { <p class="muted">{{ i.t('today.none') }}</p> }
          </section>
        </div>
        @if (latest().length) {
          <section class="stack"><div class="row"><h2 class="grow">{{ i.t('today.latest') }}</h2><a class="more" routerLink="/orders">{{ i.t('today.all') }}</a></div>
            <div class="tbl"><table><tbody>@for (o of latest(); track o.id) { <tr class="link" [routerLink]="['/orders', o.id]"><td><a [routerLink]="['/orders', o.id]">{{ o.orderNo }}</a></td><td>{{ when(o.slotStart) }}</td><td>{{ o.customer ?? '—' }}<br /><span class="muted small">{{ o.area }}</span></td><td>{{ o.vendor ?? '—' }}</td><td><of-status [status]="o.status" /></td><td class="num"><b>{{ i.money(o.totalPaise) }}</b></td></tr> }</tbody></table></div></section>
        }
      }
    </div>
  `,
  styles: `
    .need { color: var(--ink); text-decoration: none; min-height: 76px; font-weight: 500; transition: transform 0.15s, border-color 0.15s; } .need:hover { transform: translateY(-2px); border-color: var(--brinjal); } .need b { font-family: var(--display); font-size: 27px; font-weight: 750; } .need > hs-icon { color: var(--edge); }
    .ic { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; background: var(--brinjal-soft); color: var(--brinjal); } .need.hot { border-color: #f3a5b0; background: var(--bad-soft); } .need.hot b { color: var(--bad); } .hot .ic { background: var(--bad); color: #fff; }
    .charts > * { min-width: 0; } .charts { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 16px; } .charts .stack { align-content: start; gap: 14px; } @media (max-width: 900px) { .charts { grid-template-columns: minmax(0, 1fr); } }
    .bars { display: flex; gap: 6px; height: 210px; border-bottom: 0; } .bar { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); text-decoration: none; } .bar i { width: 100%; max-width: 34px; min-height: 3px; border-radius: 6px 6px 0 0; background: #b9c5fb; transition: height 0.6s cubic-bezier(0.2, 0.8, 0.2, 1); } .bar:hover i { background: #8c9ff5; } .bar.on i { background: var(--press); } .bar.on { color: var(--ink); font-weight: 600; } .val { color: var(--ink); } .d { font-size: 11px; line-height: 1.2; text-align: center; min-height: 27px; } @media (max-width: 600px) { .bars { gap: 3px; } .d { font-size: 9.5px; } }
    .line { display: grid; grid-template-columns: minmax(0, 140px) minmax(0, 1fr) 30px; align-items: center; gap: 12px; color: var(--ink); text-decoration: none; } .line b { text-align: right; } .rail { height: 10px; border-radius: 5px; background: var(--paper); overflow: hidden; } .rail i { display: block; height: 100%; border-radius: 0 5px 5px 0; background: var(--brinjal); transition: width 0.6s; }
    .hello { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 20px; border-radius: 22px; background: var(--card); border: 1px solid var(--line); box-shadow: var(--lift); overflow: hidden; } .txt { display: grid; gap: 10px; align-content: center; padding: 26px 28px; } .txt h1 { font-size: 34px; } .txt .row { flex-wrap: wrap; } .shots { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; height: 190px; } .shots hs-art:first-child { --at: 8% 20%; }
    .figs { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 14px; } .fig { display: grid; grid-template-columns: auto 1fr; column-gap: 14px; align-items: center; } .fig .ic { grid-row: span 2; } .fig > span:not(.ic) { color: var(--muted); align-self: end; } .fig b { font-family: var(--display); font-size: 27px; font-weight: 750; line-height: 1.15; } .g { background: var(--go-soft); color: var(--go); } .a { background: var(--turmeric-soft); color: #8a5a00; } .p { background: #efe9fd; color: #6a3fc4; }
    .more { color: var(--brinjal); font-weight: 600; } @media (max-width: 860px) { .hello { grid-template-columns: minmax(0, 1fr); } .shots { height: 120px; order: -1; } .txt { padding: 4px 18px 20px; } }
    .split { display: flex; gap: 2px; height: 16px; } .split i { min-width: 4px; } .split i:first-child { border-radius: 8px 0 0 8px; } .split i:last-child { border-radius: 0 8px 8px 0; } .legend { display: flex; flex-wrap: wrap; gap: 8px 22px; } .legend span { display: inline-flex; align-items: center; gap: 8px; } .legend i { width: 12px; height: 12px; border-radius: 4px; } i.v { background: #3987e5; } i.b { background: #199e70; } i.h { background: #c98500; }
  `,
})
export class TodayPage extends Page {
  protected readonly d = signal<Dash | null>(null);
  protected readonly flow = computed(() => FLOW.filter((s) => this.d()?.byStatus[s]));
  protected readonly most = computed(() => Math.max(1, ...Object.values(this.d()?.byStatus ?? {})));
  /** Sales of the finished jobs: what vendors earn, what stays with the branch, what goes to head office. */
  protected readonly split = computed(() => {
    const m = this.d()?.money;
    if (!m || m.totalPaise <= 0) return null;
    const hq = Math.min(Math.max(0, m.hqSharePaise), Math.max(0, m.commissionPaise));
    return [
      { key: 'v', text: 'today.to_vendors', paise: m.totalPaise - m.commissionPaise },
      { key: 'b', text: 'today.to_branch', paise: m.commissionPaise - hq },
      { key: 'h', text: 'today.hq', paise: hq },
    ].filter((x) => x.paise > 0);
  });
  protected readonly now = new Date();
  private readonly orders = signal<Row[]>([]);
  /** The newest bookings: order numbers count up within a branch. */
  protected readonly latest = computed(() => this.orders().slice(0, 6));
  /** A week back and a week ahead. The list holds 200 orders at most, so days before its oldest one are left out. */
  protected readonly days = computed(() => {
    const key = (t: string | number) => new Date(new Date(t).getTime() + 330 * 60000).toISOString().slice(0, 10);
    const list = this.orders();
    const oldest = list.length >= 200 ? key(list[list.length - 1].slotStart) : '';
    const now = key(Date.now());
    const out = Array.from({ length: 14 }, (_, n) => Date.now() + (n - 6) * 86400000).map((t) => ({ ymd: key(t), name: this.i.date(new Date(t), { day: 'numeric', month: 'short' }), today: key(t) === now, n: 0, part: 0 })).filter((x) => x.ymd > oldest);
    for (const o of list) if (o.status !== 'CANCELLED') { const d = out.find((x) => x.ymd === key(o.slotStart)); if (d) d.n++; }
    const most = Math.max(1, ...out.map((x) => x.n));
    for (const x of out) x.part = (x.n / most) * 74;
    return out;
  });
  protected readonly needs = computed(() => {
    const a = this.d()!.attention;
    return [
      { key: 'escalated', icon: 'warning', n: a.escalated, hot: true, to: '/orders', q: { status: 'ESCALATED' }, perm: 'order.view' as const },
      { key: 'late', icon: 'late', n: a.late, hot: true, to: '/orders', q: { status: 'ASSIGNED' }, perm: 'order.view' as const },
      { key: 'claims', icon: 'cash', n: a.unpaidClaims, hot: true, to: '/orders', q: { status: 'COMPLETED' }, perm: 'order.view' as const },
      { key: 'complaints', icon: 'complaint', n: a.complaints, hot: a.urgent > 0, to: '/complaints', q: {}, perm: 'complaint.manage' as const },
      { key: 'leads', icon: 'leads', n: a.leads, hot: false, to: '/calls', q: {}, perm: 'lead.manage' as const },
      { key: 'approvals', icon: 'approval', n: a.approvals, hot: false, to: '/approvals', q: {}, perm: 'order.override.approve' as const },
      { key: 'vendors', icon: 'people', n: a.vendors, hot: false, to: '/vendors', q: {}, perm: 'vendor.kyc.approve' as const },
      { key: 'moves', icon: 'move', n: a.moves, hot: false, to: '/vendors', q: {}, perm: 'vendor.kyc.approve' as const },
      { key: 'papers', icon: 'badge', n: a.papers, hot: false, to: '/vendors', q: {}, perm: 'vendor.view' as const },
      { key: 'settlements', icon: 'bank', n: a.settlements, hot: false, to: '/money', q: {}, perm: 'finance.settle' as const },
    ].filter((x) => this.office.can(x.perm));
  });
  protected readonly calm = computed(() => this.needs().every((n) => !n.n));
  constructor() {
    super();
    this.every(15000, async () => this.d.set(await this.office.get<Dash>('dashboard')));
    this.every(60000, async () => this.orders.set(await this.office.get<Row[]>('orders')));
  }
}
