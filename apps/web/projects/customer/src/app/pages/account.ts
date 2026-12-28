import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref } from '@ionic/angular';
import type { Lang } from '@hs/shared';
import { Shop } from '../core/shop';
import { Bar, DeleteAccount, I18n, Icon, LANGS, Prefs, Session, store, Voice } from '@hs/web';

@Component({
  imports: [IonContent, RouterLink, IonRouterLinkWithHref, Bar, Icon, DeleteAccount],
  template: `
    <hs-bar [title]="i.t('tab.account')" />
    <ion-content>
      <div class="wrap">
        @if (session.user(); as u) {
          <div class="row"><hs-icon name="user" [size]="28" /><h1>{{ u.name || i.t('account.hello') }}</h1></div>
        } @else {
          <a class="btn block" routerLink="/login" [queryParams]="{ next: '/tabs/account' }">{{ i.t('login.title') }}</a>
        }
        <section class="stack"><h2>{{ i.t('account.lang') }}</h2>
          <div class="langs">
            @for (l of langs; track l.code) { <button type="button" [lang]="l.code" [class.on]="prefs.lang() === l.code" [attr.aria-pressed]="prefs.lang() === l.code" (click)="lang(l.code, l.name)">{{ l.name }}</button> }
          </div>
        </section>
        <button type="button" role="switch" class="card row tgl" [attr.aria-checked]="prefs.voiceMode()" (click)="voiceMode()">
          <hs-icon name="ear" [size]="26" /><span class="grow"><b>{{ i.t('account.voice') }}</b><br /><span class="muted">{{ i.t('account.voice_sub') }}</span></span><span class="sw" [class.on]="prefs.voiceMode()"></span>
        </button>
        <a class="card row link" routerLink="/area"><hs-icon name="pin" [size]="26" /><span class="grow"><span class="muted small">{{ i.t('account.area') }}</span><br /><b>{{ prefs.area()?.name }}</b></span><hs-icon name="next" [size]="20" /></a>
        @if (session.loggedIn()) { <button type="button" class="btn danger" (click)="logout()">{{ i.t('account.logout') }}</button><hs-delete-account (gone)="forget()" /> }
      </div>
    </ion-content>
  `,
  styles: `
    hs-icon { color: var(--brinjal); } .langs { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; }
    .langs button { min-height: 58px; border-radius: 12px; border: 1px solid var(--line); background: var(--card); font-weight: 600; } .langs .on { background: var(--brinjal); border-color: var(--brinjal); color: #fff; }
    .tgl { width: 100%; text-align: left; } .link { color: var(--ink); text-decoration: none; }
    .sw { width: 54px; height: 32px; border-radius: 16px; background: var(--edge); position: relative; transition: background 0.15s; } .sw::after { content: ''; position: absolute; left: 4px; top: 4px; width: 24px; height: 24px; border-radius: 50%; background: #fff; transition: transform 0.15s; } .sw.on { background: var(--go); } .sw.on::after { transform: translateX(22px); }
  `,
})
export class AccountPage {
  protected readonly i = inject(I18n);
  protected readonly prefs = inject(Prefs);
  protected readonly session = inject(Session);
  protected readonly langs = LANGS;
  private readonly voice = inject(Voice);
  private readonly shop = inject(Shop);

  protected lang(code: Lang, name: string): void {
    this.prefs.lang.set(code);
    void this.voice.say(name, code);
    void this.session.saveProfile({ lang: code }).catch(() => undefined);
  }

  protected voiceMode(): void {
    const on = !this.prefs.voiceMode();
    this.prefs.voiceMode.set(on);
    if (on) void this.voice.say(this.i.t('account.voice'));
    void this.session.saveProfile({ voiceMode: on }).catch(() => undefined);
  }

  protected async logout(): Promise<void> {
    await this.session.logout();
    this.clear();
  }

  protected forget(): void {
    store.set('mobile', null);
    this.clear();
  }

  private clear(): void {
    this.shop.address.set(null);
    this.shop.slot.set(null);
  }
}
