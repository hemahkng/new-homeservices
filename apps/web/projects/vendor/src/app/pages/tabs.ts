import { Component, inject } from '@angular/core';
import { IonTabBar, IonTabButton, IonTabs } from '@ionic/angular';
import { I18n, Icon } from '@hs/web';

/** Tabs at the bottom of a phone; the same tabs as a menu along the top of a computer screen. */
@Component({
  imports: [IonTabs, IonTabBar, IonTabButton, Icon],
  template: `
    <ion-tabs>
      <ion-tab-bar slot="bottom">
        <div class="brand"><img src="icon.svg" width="38" height="38" alt="" /><b>{{ i.t('app.name') }}</b></div>
        <ion-tab-button tab="jobs"><hs-icon name="tool" [size]="24" />{{ i.t('tab.jobs') }}</ion-tab-button>
        <ion-tab-button tab="money"><hs-icon name="cash" [size]="24" />{{ i.t('tab.money') }}</ion-tab-button>
        <ion-tab-button tab="calendar"><hs-icon name="clock" [size]="24" />{{ i.t('tab.calendar') }}</ion-tab-button>
        <ion-tab-button tab="me"><hs-icon name="user" [size]="24" />{{ i.t('tab.me') }}</ion-tab-button>
      </ion-tab-bar>
    </ion-tabs>
  `,
  styles: `
    .tab-selected hs-icon { --solid: currentColor; } .brand { display: none; }
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) {
      ion-tab-bar { order: -1; --background: #fff; --color: var(--muted); --color-selected: var(--brinjal); --border: 0; height: clamp(54px, 9vh, 72px); padding: 0 max(20px, calc(50% - 530px)); justify-content: flex-start; gap: 4px; box-shadow: none; border-bottom: 1px solid var(--line); }
      .brand { display: flex; align-items: center; gap: 12px; margin-right: auto; color: var(--brinjal-deep); font-family: var(--display); font-size: 21px; white-space: nowrap; }
      ion-tab-button { flex: none; max-width: none; --padding-start: 16px; --padding-end: 16px; font-size: 16px; font-weight: 500; height: 44px; border-radius: 14px; }
      ion-tab-button hs-icon { display: none; } ion-tab-button.tab-selected { background: var(--brinjal-soft); font-weight: 600; } ion-tab-button.tab-selected::before { display: none; }
    }
  `,
})
export class TabsPage {
  protected readonly i = inject(I18n);
}
