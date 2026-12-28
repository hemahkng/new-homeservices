import { Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Page } from '../core/page';

interface Ov { id: string; orderId: string; orderNo: string; oldTotalPaise: number; newTotalPaise: number; reasonCode: string; note: string; fundedBy: string; requestedBy: string | null; createdAt: string }

@Component({
  imports: [RouterLink],
  template: `
    <div class="page"><h1>{{ i.t('menu.approvals') }}</h1><p class="muted">{{ i.t('ov.intro') }}</p>
      @for (x of list(); track x.id) {
        <section class="card row wrapx"><div class="grow stack"><span class="big num">{{ i.money(x.oldTotalPaise) }} → <b>{{ i.money(x.newTotalPaise) }}</b></span><span><a [routerLink]="['/orders', x.orderId]"><b>{{ x.orderNo }}</b></a> · {{ i.t('why.' + x.reasonCode) }}: {{ x.note }}</span><span class="muted">{{ x.requestedBy }}, {{ time(x.createdAt) }} · {{ i.t('order.who_pays') }}: {{ i.t('fund.' + x.fundedBy) }}</span></div>
          <button type="button" class="btn danger" [disabled]="busy()" (click)="decide(x.id, false)">{{ i.t('ov.no') }}</button><button type="button" class="btn" [disabled]="busy()" (click)="decide(x.id, true)">{{ i.t('ov.yes') }}</button></section>
      } @empty { @if (list()) { <p class="card none">{{ i.t('ov.none') }}</p> } }
    </div>
  `,
  styles: `.big { font-size: 20px; } .wrapx { flex-wrap: wrap; } .stack { gap: 4px; }`,
})
export class ApprovalsPage extends Page {
  protected readonly list = signal<Ov[] | null>(null);
  constructor() {
    super();
    this.every(15000, () => this.load());
  }
  private async load(): Promise<void> {
    this.list.set(await this.office.get<Ov[]>('order-overrides', { status: 'PENDING_APPROVAL' }));
  }
  protected decide(id: string, approve: boolean): void {
    void this.act(async () => {
      await this.office.send('POST', `order-overrides/${id}/decision`, { approve });
      await this.load();
    }, approve ? 'order.changed' : 'ov.rejected');
  }
}
