import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonContent, IonHeader, IonRouterLinkWithHref, IonToolbar } from '@ionic/angular';
import { Service } from '../core/models';
import { Shop } from '../core/shop';
import { CartDock } from '../shared/cart-dock';
import { Art, I18n, Icon, iconFor, Prefs, Speak, Ui, Voice } from '@hs/web';

@Component({
  imports: [IonHeader, IonToolbar, IonContent, FormsModule, RouterLink, IonRouterLinkWithHref, Icon, Art, Speak, CartDock],
  template: `
    <ion-header class="ion-no-border">
      <ion-toolbar>
        <div class="top">
          <a class="area grow" routerLink="/area" routerDirection="forward"><hs-icon name="pin" [size]="24" /><span>{{ prefs.area()?.name }}</span></a>
          <a class="ib" routerLink="/tabs/account" [attr.aria-label]="i.t('account.voice')"><hs-icon name="speaker" [size]="22" /></a>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="hero" [class.short]="text().trim()"><div class="cols">
        <div class="say">
        <h1>{{ i.t('home.title') }}</h1>
        <div class="find">
          <hs-icon name="search" [size]="24" />
          <input type="search" enterkeyhint="search" [placeholder]="i.t('home.search')" [attr.aria-label]="i.t('home.search')" [(ngModel)]="text" />
          @if (voice.canListen) {
            <button type="button" class="mic" [class.live]="voice.listening()" (click)="speakSearch()" [attr.aria-label]="i.t('home.speak')"><hs-icon name="mic" [size]="24" /></button>
          }
        </div>
        @if (voice.listening()) { <p aria-live="polite">{{ i.t('home.listening') }}</p> }
        <ul class="sure">@for (p of sure(); track p.text) { <li><hs-icon name="check" [size]="20" />{{ p.text }}</li> }</ul>
      </div>
        @if (!text().trim()) { <div class="shots" aria-hidden="true"><hs-art name="hero" [fill]="true" [now]="true" /><hs-art name="plumbing" [fill]="true" [now]="true" /><hs-art name="paint" [fill]="true" [now]="true" /></div> }
      </div></div>
      <div class="wrap wide">
        @if (text().trim()) {
          <div class="card pad0">
            @for (s of found(); track s.id) {
              <a class="hit row" [routerLink]="['/service', s.id]"><hs-art [name]="shop.icon(s.id)" [size]="52" /><b class="grow">{{ s.name }}</b><span class="num">{{ from(s) }}</span><hs-speak [text]="s.name" /></a>
            } @empty {
              @if (shop.catalog()) {
                <div class="none stack"><p>{{ i.t('home.no_match') }}</p><button type="button" class="btn sun" (click)="ui.talkOpen.set(true)"><hs-icon name="headset" [size]="22" />{{ i.t('talk.call_me') }}</button></div>
              }
            }
          </div>
        } @else {
          @if (shop.catalog(); as cats) {
            <div class="cats">
              @for (c of cats; track c.id) {
                <div class="cat">
                  <a [routerLink]="['/category', c.id]"><span class="ph"><hs-art [name]="icon(c.code)" [fill]="true" /></span><span class="word"><b>{{ c.name }}</b><span class="has">{{ names(c.id) }}</span>@if (least(c.id); as p) { <span class="num low">{{ p }}</span> }</span></a>
                  <hs-speak [text]="c.name" />
                </div>
              }
            </div>
            <section class="stack">
              <h2>{{ i.t('home.often') }}</h2>
              <div class="often">
                @for (s of often(); track s.id) {
                  <a class="hit svc" [routerLink]="['/service', s.id]"><span class="pic"><hs-art [name]="shop.icon(s.id)" [fill]="true" /></span><b>{{ s.name }}</b><span class="row"><span class="grow"><span class="num">{{ from(s) }}</span><br /><span class="small muted">{{ shop.time(s.variants[0].durationMin) }}</span></span><span class="go" aria-hidden="true"><hs-icon name="next" [size]="22" /></span><hs-speak [text]="s.name" /></span></a>
                }
              </div>
            </section>
          } @else if (shop.catalogFailed()) {
            <div class="note stack"><p>{{ i.t('errors.network') }}</p><button type="button" class="btn light" (click)="shop.load()">{{ i.t('common.retry') }}</button></div>
          } @else {
            <div class="cats" aria-hidden="true"><div class="cat wait"></div><div class="cat wait"></div></div>
          }
          <section class="how">
            <h2>{{ i.t('home.how') }}</h2>
            <ol>
              <li><span class="dot"><hs-icon name="list" [size]="30" /></span><b>{{ i.t('home.how1') }}</b><span>{{ i.t('home.how1_sub') }}</span></li>
              <li><span class="dot"><hs-icon name="truck" [size]="30" /></span><b>{{ i.t('home.how2') }}</b><span>{{ i.t('home.how2_sub') }}</span></li>
              <li><span class="dot"><hs-icon name="lock" [size]="30" /></span><b>{{ i.t('order.code') }}</b><span>{{ i.t('order.code_sub') }}</span></li>
            </ol>
          </section>
          <div class="helps"><a class="help row send" routerLink="/photos" routerDirection="forward"><span class="ic"><hs-icon name="camera" [size]="26" /></span><span class="grow"><b>{{ i.t('photos.banner') }}</b><span>{{ i.t('photos.banner_sub') }}</span></span><hs-speak [text]="i.t('photos.banner') + '. ' + i.t('photos.banner_sub')" /></a>
          <button type="button" class="help row" (click)="ui.talkOpen.set(true)">
            <span class="ic"><hs-icon name="headset" [size]="26" /></span>
            <span class="grow"><b>{{ i.t('talk.banner') }}</b><span>{{ i.t('talk.banner_sub') }}</span></span>
            <hs-icon name="next" [size]="22" />
          </button></div>
        }
      </div>
    </ion-content>
    <hs-cart-dock />
  `,
  styles: `
    .top { display: flex; align-items: center; min-height: 58px; padding: 0 8px; }
    .area { display: flex; align-items: center; gap: 8px; color: var(--ink); font-weight: 600; text-decoration: none; min-height: 48px; padding: 0 8px; } .area hs-icon { color: var(--brinjal); } .area span { border-bottom: 1px dashed var(--edge); }
    .ib { width: 48px; height: 48px; display: grid; place-items: center; color: var(--brinjal); }
    .hero { background: var(--card); } .cols { padding: 18px 16px 22px; display: grid; gap: 18px; } .say { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-content: center; }
    h1 { font-size: 30px; font-weight: 800; color: var(--brinjal-deep); text-wrap: balance; }
    .find { display: flex; align-items: center; gap: 10px; min-width: 0; background: var(--card); border: 1px solid var(--edge); border-radius: 16px; padding: 4px 4px 4px 16px; box-shadow: var(--lift); } .find > hs-icon { color: var(--brinjal); }
    .find input { flex: 1; width: 100%; min-width: 0; min-height: 52px; border: 0; background: none; outline: none; } .find:focus-within { border-color: var(--brinjal); box-shadow: 0 0 0 3px var(--brinjal-soft); }
    .mic { width: 52px; height: 52px; border: 0; border-radius: 13px; flex: none; background: var(--brinjal); color: #fff; display: grid; place-items: center; } .mic.live { background: var(--go); }
    .sure { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 18px; color: var(--muted); } .sure li { display: flex; align-items: center; gap: 7px; } .sure hs-icon { color: var(--go); }
    .shots { display: grid; grid-template: 104px 104px / 1.5fr 1fr; gap: 8px; } .shots hs-art { border-radius: 16px; } .shots hs-art:first-child { grid-row: span 2; --at: 17% 20%; }
    .wrap { gap: 30px; padding-top: 24px; } h2 { font-size: 1.4em; font-weight: 750; color: var(--brinjal-deep); }
    .cats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
    .cat, .svc { position: relative; background: var(--card); border: 1px solid var(--line); border-radius: 18px; overflow: hidden; box-shadow: var(--lift); transition: box-shadow 0.2s; } .cat:hover, .svc:hover { box-shadow: 0 18px 36px -18px rgb(23 32 46 / 0.4); }
    .cat a { display: grid; color: var(--ink); text-decoration: none; } .ph, .pic { display: block; height: 118px; overflow: hidden; } .ph hs-art, .pic hs-art { transition: transform 0.4s; } .cat:hover .ph hs-art, .svc:hover .pic hs-art { transform: scale(1.04); }
    .word { display: grid; gap: 2px; padding: 12px 14px 14px; } .cat b { font-weight: 600; font-size: 1.08em; line-height: 1.25; } .has { display: none; color: var(--muted); font-size: 0.92em; } .low { color: var(--brinjal); font-weight: 600; }
    .cat hs-speak:not(:empty) { display: grid; justify-items: start; padding: 0 14px 12px; } .cat.wait { min-height: 190px; background: #e9edf3; }
    .hit { color: var(--ink); text-decoration: none; } .hit.row { padding: 10px 16px 10px 12px; min-height: 72px; } .hit b { font-weight: 600; } .hit .num { color: var(--brinjal); font-weight: 600; }
    .often { display: grid; grid-template-columns: repeat(auto-fill, minmax(156px, 1fr)); gap: 12px; } .svc { display: grid; grid-template-rows: auto 1fr auto; gap: 10px; padding-bottom: 14px; } .svc > b, .svc > .row { padding: 0 14px; } .svc > b { line-height: 1.3; }
    .go { width: 38px; height: 38px; flex: none; border-radius: 12px; display: grid; place-items: center; background: var(--brinjal-soft); color: var(--brinjal); } .svc:hover .go { background: var(--brinjal); color: #fff; }
    .how { background: var(--card); border: 1px solid var(--line); border-radius: 20px; padding: 22px 18px; } ol { list-style: none; margin: 18px 0 0; padding: 0; display: grid; gap: 18px; counter-reset: s; }
    .how li { counter-increment: s; display: grid; grid-template-columns: 60px 1fr; column-gap: 14px; } .dot { grid-row: span 2; width: 60px; height: 60px; border-radius: 16px; display: grid; place-items: center; background: var(--brinjal-soft); color: var(--brinjal); } .how li b { font-weight: 600; font-size: 1.08em; align-self: end; } .how li b::before { content: counter(s) '. '; color: var(--brinjal); } .how li > span:last-child { color: var(--muted); }
    .none { padding: 18px 16px; }
    .helps { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; } .help { width: 100%; border: 0; text-align: left; border-radius: 18px; padding: 20px; background: var(--brinjal-deep); color: #fff; text-decoration: none; } .send { background: var(--brinjal); }
    .help .ic { width: 54px; height: 54px; border-radius: 15px; display: grid; place-items: center; background: rgb(255 255 255 / 0.15); } .help b { font-weight: 600; } .help span.grow { display: grid; } .help .grow span { opacity: 0.85; font-size: 0.94em; }
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) {
      ion-header { display: none; }
      .cols { max-width: 1220px; margin: 0 auto; padding: clamp(18px, 4.5vh, 48px) 20px; grid-template-columns: minmax(0, 1fr) minmax(0, 1.08fr); gap: clamp(24px, 4vw, 60px); align-items: center; } .say { gap: clamp(14px, 3vh, 26px); }
      h1 { font-size: clamp(27px, min(4.2vw, 8vh), 60px); line-height: 1.12; letter-spacing: -0.01em; } .find input { min-height: clamp(46px, 7vh, 58px); }
      .shots { grid-template: 1fr 1fr / 1.35fr 1fr; height: clamp(250px, 58vh, 540px); gap: 14px; } .shots hs-art { border-radius: 22px; }
      .wrap { max-width: none; padding: 40px max(20px, calc(50% - 590px)) 64px; gap: 52px; } h2 { font-size: clamp(22px, 2.3vw, 30px); }
      .cats { grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 20px; } .ph { height: clamp(150px, 17vw, 230px); } .word { padding: 18px 20px 20px; gap: 5px; } .cat b { font-size: 1.28em; } .has { display: block; }
      .often { grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 18px; } .pic { height: 160px; }
      .how { padding: 34px; } ol { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 30px; }
    }
  `,
})
export class HomePage {
  protected readonly i = inject(I18n);
  protected readonly prefs = inject(Prefs);
  protected readonly shop = inject(Shop);
  protected readonly ui = inject(Ui);
  protected readonly voice = inject(Voice);
  protected readonly icon = iconFor;
  protected readonly text = signal('');
  protected readonly found = computed(() => this.shop.search(this.text()));
  protected readonly often = computed(() => this.shop.services().slice(0, 8));

  /** What is true for every booking. The warranty is the shortest one in the list, so it is never too much. */
  protected readonly sure = computed(() => {
    const days = this.shop.services().flatMap((s) => s.variants.map((v) => v.warrantyDays));
    const least = days.length ? Math.min(...days) : 0;
    return [{ text: this.i.t('service.gst') }, { text: least > 0 ? this.i.t('service.warranty', { n: least }) : this.i.t('service.parts') }];
  });

  private inTrade(id: string): Service[] {
    return ((this.shop.catalog() ?? []).find((c) => c.id === id)?.subcategories ?? []).flatMap((g) => g.services);
  }

  protected names(id: string): string {
    return this.inTrade(id).slice(0, 3).map((s) => s.name).join(', ');
  }

  protected least(id: string): string {
    const prices = this.inTrade(id).flatMap((s) => s.variants.map((v) => v.pricePaise));
    return prices.length ? this.i.t('price.from', { p: this.i.money(Math.min(...prices)) }) : '';
  }

  ionViewDidEnter(): void {
    this.voice.prompt(this.i.t('home.title'));
  }

  protected from(s: Service): string {
    const prices = s.variants.map((v) => v.pricePaise);
    const low = this.i.money(Math.min(...prices));
    return prices.length > 1 ? this.i.t('price.from', { p: low }) : low;
  }

  protected async speakSearch(): Promise<void> {
    const said = await this.voice.listen();
    if (said) {
      this.text.set(said);
      const first = this.found()[0];
      this.voice.prompt(first ? first.name : this.i.t('home.no_match'));
    } else this.ui.show(this.i.t('home.not_heard'));
  }
}
