import { Component, inject } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular';
import { I18n, Ui } from '@hs/web';

@Component({
  selector: 'app-root',
  imports: [IonApp, IonRouterOutlet],
  template: `
    <ion-app>
      <ion-router-outlet [animated]="false" />
      @if (ui.message(); as m) { <button type="button" class="msg" popover="manual" #p [class.bad]="m.bad" role="status" (click)="ui.message.set(null)">{{ m.text }}</button> {{ top(p) }} }
    </ion-app>
  `,
  styles: `
    .msg { position: fixed; inset: auto auto 24px 50%; transform: translateX(-50%); margin: 0; max-width: min(560px, 92vw); padding: 12px 18px; border: 0; border-radius: 10px; background: var(--ink); color: #fff; font-weight: 600; box-shadow: 0 8px 24px rgb(20 24 45 / 0.35); }
    .msg.bad { background: var(--bad); }
  `,
})
export class App {
  protected readonly ui = inject(Ui);
  constructor() {
    void inject(I18n).load('en');
  }
  /** Messages must sit above open dialogs, which live in the browser's top layer. */
  protected top(el: HTMLElement): string {
    queueMicrotask(() => el.isConnected && !el.matches(':popover-open') && el.showPopover());
    return '';
  }
}
