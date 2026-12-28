import { Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Page } from '../core/page';
import { Photo, SecretNumber } from '../shared/bits';

export interface Lead { id: string; orgId: string; mobile: string; name: string | null; lang: string; source: string; status: string; context: { screen?: string; voiceMode?: boolean; text?: string; cart?: { code: string; qty: number }[] }; photos: number; orderId: string | null; createdAt: string }

@Component({
  imports: [RouterLink, SecretNumber, Photo],
  template: `
    <div class="page"><div class="head"><h1>{{ i.t('menu.calls') }}</h1>@if (office.can('order.create')) { <a class="btn" routerLink="/book">{{ i.t('calls.new') }}</a> }</div>
      <div class="tabs">@for (g of groups; track g.key) { <button type="button" [class.on]="group() === g.key" (click)="group.set(g.key); reload()">{{ i.t('calls.g_' + g.key) }}</button> }</div>
      @if (!office.can('pii.view')) { <p class="note">{{ i.t('calls.hidden') }}</p> }
      @for (l of list(); track l.id) {
        <section class="card row wrapx">
          <div class="grow info"><div class="row"><b>{{ l.name ?? i.t('calls.no_name') }}</b><of-number [masked]="l.mobile" [allowed]="office.can('pii.view', l.orgId)" [reveal]="reveal(l.id)" /></div>
            <span class="muted">{{ time(l.createdAt) }} · {{ i.t('src.' + l.source) }} · {{ i.t('lang.' + l.lang) }}@if (l.context.voiceMode) { · {{ i.t('order.cannot_read') }} }</span>
            @if (l.context.cart?.length) { <span>{{ i.t('calls.looking') }}: @for (c of l.context.cart; track c.code) { <span class="pill">{{ c.code.replaceAll('-', ' ') }} × {{ c.qty }}</span> }</span> }
            @if (l.context.text) { <span class="said">“{{ l.context.text }}”</span> }
            @if (l.photos) { @if (seen().includes(l.id)) { <div class="pics">@for (n of nums(l.photos); track n) { <of-photo [path]="'leads/' + l.id + '/photos/' + n" [alt]="i.t('calls.photo', { n: n + 1 })" /> }</div> } @else { <button type="button" class="btn light show" (click)="seen.update(add(l.id))">{{ i.t('calls.photos', { n: l.photos }) }}</button> } }</div>
          @if (office.me()?.calls) { <button type="button" class="btn light" [disabled]="busy()" (click)="call(l)">{{ i.t('call.now') }}</button> }
          @if (l.orderId) { <a class="btn light" [routerLink]="['/orders', l.orderId]">{{ i.t('calls.see_order') }}</a> }
          @else {
            <button type="button" class="btn quiet" [disabled]="busy()" (click)="mark(l, 'LOST')">{{ i.t(l.source === 'VENDOR_HELP' ? 'calls.solved' : 'calls.lost') }}</button>
            @if (l.status === 'NEW') { <button type="button" class="btn light" [disabled]="busy()" (click)="mark(l, 'FOLLOW_UP')">{{ i.t('calls.later') }}</button> }
            @if (l.source !== 'VENDOR_HELP' && office.can('order.create', l.orgId)) { <a class="btn" routerLink="/book" [queryParams]="{ lead: l.id }">{{ i.t('calls.book') }}</a> }
          }
        </section>
      } @empty { @if (list()) { <p class="card none">{{ i.t('calls.none') }}</p> } }
    </div>
  `,
  styles: `.wrapx { flex-wrap: wrap; } .info { display: grid; gap: 4px; min-width: 260px; } .said { max-width: 60ch; } .show { justify-self: start; } .pics { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }`,
})
export class CallsPage extends Page {
  protected readonly groups = [{ key: 'NEW', s: 'NEW' }, { key: 'LATER', s: 'CONTACTED,FOLLOW_UP' }, { key: 'BOOKED', s: 'CONVERTED' }, { key: 'CLOSED', s: 'LOST' }];
  protected readonly group = signal('NEW');
  protected readonly list = signal<Lead[] | null>(null);
  /** Pictures are fetched only when somebody wants to see them. */
  protected readonly seen = signal<string[]>([]);
  protected add = (id: string) => (l: string[]) => [...l, id];
  protected nums(n: number): number[] {
    return Array.from({ length: n }, (_, k) => k);
  }
  constructor() {
    super();
    this.every(10000, () => this.load());
  }
  protected reload(): void {
    void this.load().catch((e) => this.ui.error(e));
  }
  private async load(): Promise<void> {
    this.list.set(await this.office.get<Lead[]>('leads', { status: this.groups.find((g) => g.key === this.group())!.s }));
  }
  protected call(l: Lead): void {
    void this.act(() => this.office.send('POST', `leads/${l.id}/call`), 'call.ringing');
  }
  protected mark(l: Lead, status: string): void {
    void this.act(async () => {
      await this.office.send('PATCH', `leads/${l.id}`, { status });
      await this.load();
    }, 'common.saved');
  }
  private readonly revealers = new Map<string, (r: string) => Promise<string>>();
  protected reveal(id: string): (reason: string) => Promise<string> {
    if (!this.revealers.has(id)) this.revealers.set(id, async (reason) => (await this.office.send<{ value: string }>('POST', `leads/${id}/reveal`, { reason })).value);
    return this.revealers.get(id)!;
  }
}
