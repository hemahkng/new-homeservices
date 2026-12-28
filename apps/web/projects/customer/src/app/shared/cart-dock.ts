import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonRouterLinkWithHref } from '@ionic/angular';
import { Shop } from '../core/shop';
import { I18n, Icon } from '@hs/web';

/** Cart total and the way forward; appears once something is in the cart. */
@Component({
  selector: 'hs-cart-dock',
  imports: [RouterLink, IonRouterLinkWithHref, Icon],
  template: `
    @if (shop.count()) {
      <div class="dock"><div>
        <span class="grow"><span class="num total">{{ i.money(shop.total()) }}</span><br /><span class="small muted">{{ i.t('cart.items', { n: shop.count() }) }}</span></span>
        <a class="btn" routerLink="/cart"><hs-icon name="cart" [size]="24" />{{ i.t('cart.view') }}</a>
      </div></div>
    }
  `,
  styles: `.total { font-size: 1.25em; line-height: 1.1; }`,
})
export class CartDock {
  protected readonly i = inject(I18n);
  protected readonly shop = inject(Shop);
}
