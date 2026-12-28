import { Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Page } from '../core/page';
import { Dialog, Photo } from '../shared/bits';

interface Complaint {
  id: string; orgId: string; org: string; orderId: string; orderNo: string; customer: string | null; kind: string; urgent: boolean; late: boolean; text: string | null; status: string;
  dueAt: string; photos: number; notes: { at: string; by: string | null; text: string }[]; resolution: string | null; createdAt: string;
}

/** Urgent first, then by the time an answer is due. */
@Component({
  imports: [FormsModule, RouterLink, Dialog, Photo],
  template: `
    <div class="page"><h1>{{ i.t('menu.complaints') }}</h1>
      <div class="tabs">@for (g of ['OPEN', 'RESOLVED']; track g) { <button type="button" [class.on]="group() === g" (click)="group.set(g); reload()">{{ i.t('cmp.g_' + g) }}</button> }</div>
      @for (c of list(); track c.id) {
        <section class="card stack" [class.hot]="c.urgent && c.status !== 'RESOLVED'">
          <div class="row wrapx"><h2 class="grow">{{ i.t('wrong.' + c.kind) }} @if (c.urgent) { <span class="pill bad">{{ i.t('cmp.urgent') }}</span> } @if (c.status === 'IN_PROGRESS') { <span class="pill work">{{ i.t('cmp.working') }}</span> }</h2>
            @if (c.status !== 'RESOLVED') { <span [class.late]="c.late" class="muted">{{ i.t(c.late ? 'cmp.late' : 'cmp.due', { t: time(c.dueAt) }) }}</span> }</div>
          <span><a [routerLink]="['/orders', c.orderId]"><b>{{ c.orderNo }}</b></a> · {{ c.customer ?? '—' }} · <span class="muted">{{ time(c.createdAt) }}@if (office.isHq()) { · {{ c.org }} }</span></span>
          @if (c.text) { <p>“{{ c.text }}”</p> }
          @if (c.photos) { <div class="pics">@for (n of range(c.photos); track n) { <of-photo [path]="'complaints/' + c.id + '/photos/' + n" [alt]="i.t('wrong.' + c.kind)" /> }</div> }
          @if (c.notes.length) { <ul>@for (n of c.notes; track n.at) { <li>{{ n.text }} <span class="muted small">{{ n.by }}, {{ time(n.at) }}</span></li> }</ul> }
          @if (c.resolution) { <p class="answer"><b>{{ i.t('cmp.answer') }}</b> {{ c.resolution }}</p> }
          @if (c.status !== 'RESOLVED') { <div class="row wrapx">@if (c.kind === 'NOT_FIXED') { <a class="btn light" [routerLink]="['/orders', c.orderId]">{{ i.t('again.do') }}</a> }<button type="button" class="btn light" (click)="open(c, 'notes')">{{ i.t('cmp.note') }}</button><button type="button" class="btn" (click)="open(c, 'resolve')">{{ i.t('cmp.resolve') }}</button></div> }
        </section>
      } @empty { @if (list()) { <p class="card none">{{ i.t('cmp.none') }}</p> } }
      <of-dialog [open]="!!doing()" [title]="i.t(doing()?.how === 'notes' ? 'cmp.note' : 'cmp.resolve')" (closed)="doing.set(null)">
        <form class="stack" (ngSubmit)="save()"><p class="muted">{{ i.t(doing()?.how === 'notes' ? 'cmp.note_sub' : 'cmp.resolve_sub') }}</p><textarea name="text" rows="4" maxlength="1000" [attr.aria-label]="i.t('cmp.note')" [(ngModel)]="text"></textarea>
          <div class="row"><button type="button" class="btn quiet" (click)="doing.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || text().trim().length < 3">{{ i.t('common.save') }}</button></div></form>
      </of-dialog>
    </div>
  `,
  styles: `.wrapx { flex-wrap: wrap; } .hot { border: 2px solid var(--bad); } .late { color: var(--bad); font-weight: 600; } a { color: var(--brinjal); } ul { margin: 0; padding-left: 18px; } .pics { display: grid; grid-template-columns: repeat(auto-fill, 170px); gap: 10px; } .answer { background: var(--go-soft); padding: 10px 14px; border-radius: 8px; } textarea { width: 100%; padding: 10px; border: 1px solid var(--edge); border-radius: 8px; font: inherit; }`,
})
export class ComplaintsPage extends Page {
  protected readonly group = signal('OPEN');
  protected readonly list = signal<Complaint[] | null>(null);
  protected readonly doing = signal<{ c: Complaint; how: 'notes' | 'resolve' } | null>(null);
  protected readonly text = signal('');
  constructor() {
    super();
    this.every(15000, () => this.load());
  }
  protected range(n: number): number[] {
    return Array.from({ length: n }, (_, i) => i);
  }
  protected reload(): void {
    void this.load().catch((e) => this.ui.error(e));
  }
  private async load(): Promise<void> {
    this.list.set(await this.office.get<Complaint[]>('complaints', { status: this.group() }));
  }
  protected open(c: Complaint, how: 'notes' | 'resolve'): void {
    this.text.set('');
    this.doing.set({ c, how });
  }
  protected save(): void {
    const { c, how } = this.doing()!;
    void this.act(async () => {
      await this.office.send('POST', `complaints/${c.id}/${how}`, { text: this.text().trim() });
      this.doing.set(null);
      await this.load();
    }, 'common.saved');
  }
}
