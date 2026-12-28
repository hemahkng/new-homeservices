import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref } from '@ionic/angular';
import { Api } from '../core/api';
import { OrderSummary } from '../core/models';
import { Bar, I18n, Icon, look, Session, statusKey, Ui } from '@hs/web';

@Component({
  imports: [IonContent, RouterLink, IonRouterLinkWithHref, Bar, Icon],
  template: `
    <hs-bar [title]="i.t('tab.orders')" />
    <ion-content>
      <div class="wrap">
        @if (!session.loggedIn()) {
          <div class="center stack empty"><hs-icon name="list" [size]="48" /><h2>{{ i.t('orders.login') }}</h2><a class="btn" routerLink="/login" [queryParams]="{ next: '/tabs/orders' }">{{ i.t('login.title') }}</a></div>
        } @else {
          @for (o of list(); track o.id) {
            <a class="card row" [routerLink]="['/order', o.id]">
              <span class="disc" [class]="look(o.status).tone"><hs-icon [name]="look(o.status).icon" [size]="24" /></span>
              <span class="grow"><b>{{ i.t(key(o.status)) }}</b><br /><span class="muted">{{ i.date(o.slotStart, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric' }) }}</span>@if (o.kind === 'REVISIT') { <br /><b class="free">{{ i.t('rel.REVISIT') }}</b> } @if (o.feeDue) { <br /><b class="owe">{{ i.t('fee.due') }}</b> } @else if (o.payNow) { <br /><b class="owe">{{ i.t('order.to_pay') }}</b> }</span>
              <span class="num">{{ i.money(o.totalPaise) }}</span>
            </a>
          } @empty {
            @if (list()) { <div class="center stack empty"><hs-icon name="list" [size]="48" /><h2>{{ i.t('orders.none') }}</h2><a class="btn" routerLink="/tabs/home">{{ i.t('cart.browse') }}</a></div> }
          }
        }
      </div>
    </ion-content>
  `,
  styles: `
    .owe { color: var(--bad); } .free { color: var(--go); }    a.card { color: var(--ink); text-decoration: none; } .empty { padding: 48px 0; justify-items: center; } .empty hs-icon { color: var(--brinjal); }
    .disc { width: 48px; height: 48px; border-radius: 12px; display: grid; place-items: center; }
    .wait { background: var(--turmeric-soft); color: #7a4b00; } .go, .done { background: var(--go-soft); color: var(--go); } .work { background: var(--work-soft); color: var(--work); } .bad { background: var(--bad-soft); color: var(--bad); }
  `,
})
export class OrdersPage {
  protected readonly i = inject(I18n);
  protected readonly session = inject(Session);
  protected readonly list = signal<OrderSummary[] | null>(null);
  protected readonly look = look;
  protected readonly key = statusKey;
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);

  async ionViewWillEnter(): Promise<void> {
    if (!this.session.loggedIn()) return;
    try {
      this.list.set(await this.api.orders());
    } catch (e) {
      this.ui.error(e);
    }
  }
}
