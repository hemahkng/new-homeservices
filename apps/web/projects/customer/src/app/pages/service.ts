import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { Shop } from '../core/shop';
import { CartDock } from '../shared/cart-dock';
import { Art, Bar, I18n, Icon, Qty, Speak, Voice } from '@hs/web';

/** The price list: ceiling fan, wall fan, exhaust fan… each with its own price. */
@Component({
  imports: [Art, IonContent, Bar, Icon, Qty, Speak, CartDock],
  template: `
    <hs-bar [title]="svc()?.name ?? ''" back="/tabs/home" />
    <ion-content>
      @if (svc(); as s) { <div class="lead"><hs-art [name]="shop.icon(s.id)" [fill]="true" [now]="true" sizes="100vw" /><div class="in"><h1>{{ s.name }}</h1><span class="from num">{{ low() }}</span></div></div> }
      <div class="wrap">
        <div class="card pad0">
          @for (v of svc()?.variants; track v.id) {
            <div class="var">
              <hs-art [name]="shop.icon(svc()!.id, v.code)" [size]="76" />
              <div class="grow">
                <h3>{{ v.name }}</h3>
                <span class="num price">{{ i.money(v.pricePaise) }}</span><br />
                <span class="small muted">{{ shop.time(v.durationMin) }}</span>
              </div>
              <div class="act">
                <hs-speak [text]="v.name + ', ' + i.t('say.rupees', { n: v.pricePaise / 100 })" />
                <hs-qty [qty]="shop.qty(v.id)" [label]="v.name" (change)="shop.setQty(v.id, $event)" />
              </div>
            </div>
          }
        </div>
        <ul class="facts">
          <li><hs-icon name="check" [size]="22" />{{ i.t('service.gst') }}</li>
          <li><hs-icon name="check" [size]="22" />{{ i.t('service.parts') }}</li>
          @if (svc()?.variants?.[0]?.warrantyDays; as n) { <li><hs-icon name="check" [size]="22" />{{ i.t('service.warranty', { n }) }}</li> }
        </ul>
      </div>
    </ion-content>
    <hs-cart-dock />
  `,
  styles: `
    .lead { position: relative; height: clamp(170px, 30vh, 300px); display: grid; align-items: end; color: #fff; overflow: hidden; background: var(--brinjal-deep); } .lead hs-art { position: absolute; inset: 0; } .lead::after { content: ''; position: absolute; inset: 0; background: linear-gradient(transparent 20%, rgb(10 20 38 / 0.82)); }
    .lead .in { position: relative; z-index: 1; padding: 0 max(18px, calc(50% - 324px)) 20px; } .lead h1 { font-size: clamp(25px, 4vw, 38px); font-weight: 800; } .lead .from { font-weight: 600; }
    .wrap { padding-top: 22px; }
    .var { display: flex; align-items: center; gap: 14px; padding: 16px 14px; }
    .var > hs-icon { color: var(--brinjal); }
    .price { font-size: 1.2em; }
    .act { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; max-width: 40%; }
    .facts { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .facts li { display: flex; align-items: center; gap: 10px; }
    .facts hs-icon { color: var(--go); }
  `,
})
export class ServicePage {
  protected readonly i = inject(I18n);
  protected readonly shop = inject(Shop);
  private readonly voice = inject(Voice);
  private readonly id = inject(ActivatedRoute).snapshot.params['id'] as string;
  protected readonly svc = computed(() => this.shop.services().find((s) => s.id === this.id));

  protected readonly low = computed(() => {
    const p = (this.svc()?.variants ?? []).map((v) => v.pricePaise);
    return p.length > 1 ? this.i.t('price.from', { p: this.i.money(Math.min(...p)) }) : p.length ? this.i.money(p[0]) : '';
  });

  ionViewDidEnter(): void {
    this.voice.prompt(this.svc()?.name ?? '');
  }
}
