import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref } from '@ionic/angular';
import { Shop } from '../core/shop';
import { Art, Bar, I18n, Icon, Qty, Speak } from '@hs/web';

@Component({
  imports: [Art, IonContent, RouterLink, IonRouterLinkWithHref, Bar, Icon, Qty, Speak],
  template: `
    <hs-bar [title]="i.t('cart.title')" back="/tabs/home" />
    <ion-content>
      <div class="wrap">
        @if (shop.lines().length) {
          <div class="card pad0">
            @for (l of shop.lines(); track l.variant.id) {
              <div class="row line">
                <hs-art [name]="shop.icon(l.service.id, l.variant.code)" [size]="60" />
                <div class="grow"><h3>{{ l.variant.name }}</h3><span class="small muted">{{ l.service.name }}</span><br /><span class="num">{{ i.money(l.variant.pricePaise * l.qty) }}</span></div>
                <hs-qty [qty]="l.qty" [label]="l.variant.name" (change)="shop.setQty(l.variant.id, $event)" />
              </div>
            }
            <div class="row line"><h2 class="grow">{{ i.t('cart.total') }}</h2><hs-speak [text]="i.t('cart.total') + ', ' + i.t('say.rupees', { n: shop.total() / 100 })" /><span class="num sum">{{ i.money(shop.total()) }}</span></div>
          </div>
          <a class="btn light" routerLink="/tabs/home" routerDirection="back"><hs-icon name="plus" [size]="22" />{{ i.t('cart.more') }}</a>
        } @else {
          <div class="center stack empty"><hs-icon name="cart" [size]="48" /><h2>{{ i.t('cart.empty') }}</h2><a class="btn" routerLink="/tabs/home" routerDirection="back">{{ i.t('cart.browse') }}</a></div>
        }
      </div>
    </ion-content>
    @if (shop.lines().length) {
      <div class="dock"><div><a class="btn block" routerLink="/book/address">{{ i.t('cart.next') }} <hs-icon name="next" [size]="22" /></a></div></div>
    }
  `,
  styles: `.line { padding: 14px; } .line > hs-icon { color: var(--brinjal); } .sum { font-size: 1.35em; } .empty { padding: 48px 0; justify-items: center; } .empty hs-icon { color: var(--brinjal); }`,
})
export class CartPage {
  protected readonly i = inject(I18n);
  protected readonly shop = inject(Shop);
}
