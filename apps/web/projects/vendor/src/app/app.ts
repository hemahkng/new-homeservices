import { Component, inject } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular';
import { I18n, Push, Ui } from '@hs/web';
import { Help } from './shared/help';
import { OfferScreen } from './shared/offer';

@Component({
  selector: 'app-root',
  imports: [IonApp, IonRouterOutlet, Help, OfferScreen],
  template: `
    <ion-app>
      <ion-router-outlet />
      <hs-help />
      <hs-offer />
      @if (ui.message(); as m) {
        <button type="button" class="msg" [class.bad]="m.bad" role="status" (click)="ui.message.set(null)">{{ m.text }}</button>
      }
    </ion-app>
  `,
  styles: `
    .msg {
      position: fixed; z-index: 70000; left: 16px; right: 16px; bottom: calc(92px + env(safe-area-inset-bottom)); max-width: 560px; margin: 0 auto;
      padding: 14px 18px; border: 0; border-radius: 12px; background: var(--ink); color: #fff; font-weight: 600; text-align: left; box-shadow: 0 8px 24px rgb(33 18 42 / 0.3);
    }
    .msg.bad { background: var(--bad); }
  `,
})
export class App {
  protected readonly ui = inject(Ui);
  constructor() {
    inject(Push); // listens from the first moment, so a tapped message opens the right page
    void inject(I18n).load('en'); // fallback texts
  }
}
