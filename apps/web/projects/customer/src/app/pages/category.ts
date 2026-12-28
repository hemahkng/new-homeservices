import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref } from '@ionic/angular';
import { Service } from '../core/models';
import { Shop } from '../core/shop';
import { CartDock } from '../shared/cart-dock';
import { Art, Bar, I18n, Icon, iconFor, Speak, Voice } from '@hs/web';

/** Category → its subcategories, each with its services (Fan: installation, repair…). */
@Component({
  imports: [Art, IonContent, RouterLink, IonRouterLinkWithHref, Bar, Icon, Speak, CartDock],
  template: `
    <hs-bar [title]="cat()?.name ?? ''" back="/tabs/home" />
    <ion-content>
      @if (cat(); as c) { <div class="lead"><hs-art [name]="tradeIcon(c.code)" [fill]="true" [now]="true" sizes="100vw" /><div class="in"><h1>{{ c.name }}</h1></div></div> }
      <div class="wrap">
        @for (sub of cat()?.subcategories; track sub.id) {
          <section class="stack">
            <h2>{{ sub.name }}</h2>
            <div class="card pad0">
              @for (s of sub.services; track s.id) {
                <a class="svc row" [routerLink]="['/service', s.id]">
                  <hs-art [name]="shop.icon(s.id)" [size]="76" />
                  <span class="grow"><b>{{ s.name }}</b><br /><span class="num">{{ price(s) }}</span></span>
                  <hs-speak [text]="s.name" /><hs-icon class="go" name="next" [size]="20" />
                </a>
              }
            </div>
          </section>
        }
      </div>
    </ion-content>
    <hs-cart-dock />
  `,
  styles: `
    .lead { position: relative; height: clamp(170px, 30vh, 300px); display: grid; align-items: end; color: #fff; overflow: hidden; background: var(--brinjal-deep); } .lead hs-art { position: absolute; inset: 0; } .lead::after { content: ''; position: absolute; inset: 0; background: linear-gradient(transparent 20%, rgb(10 20 38 / 0.82)); }
    .lead .in { position: relative; z-index: 1; padding: 0 max(18px, calc(50% - 324px)) 20px; } .lead h1 { font-size: clamp(25px, 4vw, 38px); font-weight: 800; } .lead .from { font-weight: 600; }
    .wrap { padding-top: 22px; }
    .svc { padding: 14px; color: var(--ink); text-decoration: none; min-height: 78px; } .svc hs-icon { color: var(--brinjal); } .svc b { font-weight: 600; font-size: 1.06em; }`,
})
export class CategoryPage {
  protected readonly i = inject(I18n);
  protected readonly shop = inject(Shop);
  protected readonly tradeIcon = iconFor;
  private readonly voice = inject(Voice);
  private readonly id = inject(ActivatedRoute).snapshot.params['id'] as string;
  protected readonly cat = computed(() => this.shop.catalog()?.find((c) => c.id === this.id));

  ionViewDidEnter(): void {
    this.voice.prompt(this.cat()?.name ?? '');
  }

  protected price(s: Service): string {
    const p = s.variants.map((v) => v.pricePaise);
    return p.length > 1 ? this.i.t('price.from', { p: this.i.money(Math.min(...p)) }) : this.i.money(p[0]);
  }
}
