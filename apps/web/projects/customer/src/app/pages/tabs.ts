import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonTabBar, IonTabButton, IonTabs } from '@ionic/angular';
import { I18n, Icon, Prefs, Ui } from '@hs/web';

/** Tabs at the bottom of a phone; the same tabs as a menu along the top of a computer screen. */
@Component({
  imports: [IonTabs, IonTabBar, IonTabButton, RouterLink, Icon],
  template: `
    <ion-tabs>
      <ion-tab-bar slot="bottom">
        <div class="brand"><img src="icon.svg" width="38" height="38" alt="" /><b>{{ i.t('app.name') }}</b></div>
        <ion-tab-button tab="home"><hs-icon name="home" [size]="24" />{{ i.t('tab.home') }}</ion-tab-button>
        <ion-tab-button tab="orders"><hs-icon name="list" [size]="24" />{{ i.t('tab.orders') }}</ion-tab-button>
        <ion-tab-button tab="account"><hs-icon name="user" [size]="24" />{{ i.t('tab.account') }}</ion-tab-button>
        <div class="side"><a routerLink="/area"><hs-icon name="pin" [size]="22" />{{ prefs.area()?.name }}</a><button type="button" (click)="ui.talkOpen.set(true)"><hs-icon name="headset" [size]="22" />{{ i.t('talk.short') }}</button></div>
      </ion-tab-bar>
    </ion-tabs>
  `,
  styles: `
    .tab-selected hs-icon { --solid: currentColor; } .brand, .side { display: none; }
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) {
      ion-tab-bar { order: -1; --background: #fff; --color: var(--muted); --color-selected: var(--brinjal); --border: 0; height: clamp(54px, 9vh, 72px); padding: 0 max(20px, calc(50% - 590px)); justify-content: flex-start; gap: 4px; box-shadow: none; border-bottom: 1px solid var(--line); }
      .brand, .side { display: flex; align-items: center; gap: 12px; color: var(--brinjal-deep); } .brand { margin-right: auto; font-family: var(--display); font-size: 21px; white-space: nowrap; }
      ion-tab-button { flex: none; max-width: none; --padding-start: 16px; --padding-end: 16px; font-size: 16px; font-weight: 500; height: 44px; border-radius: 14px; }
      ion-tab-button hs-icon { display: none; } ion-tab-button.tab-selected { background: var(--brinjal-soft); font-weight: 600; } ion-tab-button.tab-selected::before { display: none; }
      .side { gap: 8px; margin-left: 10px; } .side a, .side button { display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 0 16px; border-radius: 14px; font-weight: 600; text-decoration: none; border: 0; color: var(--ink); background: none; } .side a hs-icon { color: var(--brinjal); } .side button { background: var(--brinjal); color: #fff; }
    }
    @media (max-width: 899px) { .side a { display: none !important; } }
  `,
})
export class TabsPage {
  protected readonly i = inject(I18n);
  protected readonly prefs = inject(Prefs);
  protected readonly ui = inject(Ui);
}
