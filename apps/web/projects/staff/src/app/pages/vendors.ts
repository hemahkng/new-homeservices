import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Page } from '../core/page';
import { Dialog } from '../shared/bits';

interface Row { membershipId: string; orgId: string; name: string | null; mobile: string; kycStatus: string; membershipStatus: string; rating: number; skillsWaiting: number; type: string; validTo: string | null }
interface Ask { id: string; kind: 'TRAVEL' | 'TRANSFER'; orgId: string; org: string; fromOrg: string; name: string | null; mobile: string; rating: number; ratingCount: number; openComplaints: number; skills: { serviceId: string; code: string }[]; from: string | null; to: string | null; homeToo: boolean }
interface Paper { id: string; type: string; expiresOn: string | null; over: boolean; fresh: boolean; name: string | null; membershipId: string }

@Component({
  imports: [RouterLink, FormsModule, Dialog],
  template: `
    <div class="page"><h1>{{ i.t('menu.vendors') }}</h1>
      @if (asks().length) { <section class="stack"><h2>{{ i.t('mv.title') }}</h2>
        @for (a of asks(); track a.id) { <div class="card row wrapx ask"><div class="grow"><b class="who">{{ a.name }}</b> @if (a.ratingCount) { <span>★ {{ a.rating.toFixed(1) }}</span> } <span class="mono muted">{{ a.mobile }}</span><br />
            <span>{{ a.fromOrg }} → <b>{{ a.org }}</b> · {{ i.t('mv.' + a.kind) }}@if (a.from && a.to) { : {{ when(a.from) }} – {{ last(a.to) }} }@if (a.homeToo) { · {{ i.t('mv.home_too') }} }</span><br />
            <span class="muted">{{ words(a) }}</span>@if (a.openComplaints) { <br /><span class="pill bad">{{ i.t('mv.complaints', { n: a.openComplaints }) }}</span> }</div>
          @if (office.can('vendor.kyc.approve', a.orgId)) { <button type="button" class="btn danger" [disabled]="busy()" (click)="no.set(a); why.set('')">{{ i.t('mv.no') }}</button><button type="button" class="btn" [disabled]="busy()" (click)="decide(a, true)">{{ i.t('mv.yes') }}</button> }</div> }
        <p class="muted">{{ i.t('mv.sub') }}</p></section> }
      @if (papers().length) { <section class="card stack"><h2>{{ i.t('pap.title') }}</h2>@for (d of papers(); track d.id) { <a class="row pap" [routerLink]="['/vendors', d.membershipId]"><b>{{ d.name }}</b><span class="grow">{{ i.t('doc.' + d.type) }}</span><span class="pill" [class.bad]="d.over" [class.wait]="!d.over">{{ d.fresh ? i.t('pap.fresh') : i.t(d.over ? 'pap.over' : 'pap.until', { d: when(d.expiresOn + 'T06:30:00Z') }) }}</span></a> }</section> }
      <of-dialog [open]="!!no()" [title]="i.t('mv.no')" (closed)="no.set(null)"><form class="stack" (ngSubmit)="decide(no()!, false)"><label class="field"><span>{{ i.t('common.reason') }}</span><input name="mr" maxlength="300" [(ngModel)]="why" /></label>
        <div class="row"><button type="button" class="btn quiet" (click)="no.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn danger" [disabled]="busy() || why().trim().length < 3">{{ i.t('mv.no') }}</button></div></form></of-dialog>
      <div class="tabs">@for (g of groups; track g) { <button type="button" [class.on]="group() === g" (click)="group.set(g); reload()">{{ i.t('kyc.' + g) }}</button> }</div>
      <div class="tbl"><table><thead><tr><th>{{ i.t('login.name') }}</th><th>{{ i.t('login.mobile') }}</th><th>{{ i.t('app.branch') }}</th><th>{{ i.t('orders.status') }}</th><th>{{ i.t('vendor.rating') }}</th></tr></thead><tbody>
        @for (v of list(); track v.membershipId) { <tr class="link" (click)="open(v.membershipId)"><td><a [routerLink]="['/vendors', v.membershipId]" (click)="$event.stopPropagation()">{{ v.name ?? '—' }}</a> @if (v.type === 'GUEST') { <span class="pill">{{ i.t('mv.guest', { d: last(v.validTo!) }) }}</span> }</td><td class="mono">{{ v.mobile }}</td><td>{{ office.code(v.orgId) }}</td><td><span class="pill" [class.wait]="v.kycStatus === 'SUBMITTED'" [class.go]="v.kycStatus === 'APPROVED'" [class.bad]="v.kycStatus === 'CHANGES_NEEDED'">{{ i.t('kyc.' + v.kycStatus) }}</span> @if (v.kycStatus === 'APPROVED' && v.skillsWaiting) { <span class="pill wait">{{ i.t('vendor.new_skills', { n: v.skillsWaiting }) }}</span> }</td><td>{{ v.rating ? '★ ' + v.rating.toFixed(1) : '—' }}</td></tr> }
      </tbody></table>@if (list() && !list()!.length) { <p class="none">{{ i.t('vendor.none') }}</p> }</div></div>
  `,
  styles: `.wrapx { flex-wrap: wrap; } .ask { border-color: var(--turmeric); } .who { font-size: 17px; } .pap { color: var(--ink); text-decoration: none; min-height: 40px; }`,
})
export class VendorsPage extends Page {
  protected readonly groups = ['SUBMITTED', 'APPROVED', 'CHANGES_NEEDED', 'PENDING'];
  protected readonly group = signal('SUBMITTED');
  protected readonly list = signal<Row[] | null>(null);
  protected readonly asks = signal<Ask[]>([]);
  protected readonly papers = signal<Paper[]>([]);
  protected readonly no = signal<Ask | null>(null);
  protected readonly why = signal('');
  private readonly router = inject(Router);
  constructor() {
    super();
    this.every(20000, () => this.load());
  }
  protected reload(): void {
    void this.load().catch((e) => this.ui.error(e));
  }
  private async load(): Promise<void> {
    const [list, asks, papers] = await Promise.all([this.office.get<Row[]>('vendors', { kycStatus: this.group() }), this.office.get<Ask[]>('moves'), this.office.get<Paper[]>('papers')]);
    this.papers.set(papers);
    this.list.set(list);
    this.asks.set(asks);
  }
  protected last(at: string): string {
    return this.when(new Date(new Date(at).getTime() - 1).toISOString());
  }
  protected words(a: Ask): string {
    return a.skills.map((s) => s.code.replaceAll('-', ' ')).join(', ');
  }
  protected decide(a: Ask, approve: boolean): void {
    void this.act(async () => {
      await this.office.send('POST', `moves/${a.id}/decision`, approve ? { approve } : { approve, reason: this.why().trim() });
      this.no.set(null);
      await this.load();
    }, 'common.saved');
  }
  protected open(id: string): void {
    void this.router.navigate(['/vendors', id]);
  }
}
