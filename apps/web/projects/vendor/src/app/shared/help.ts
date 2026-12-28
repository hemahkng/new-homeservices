import { Component, inject, signal } from '@angular/core';
import { IonModal } from '@ionic/angular';
import { I18n, Icon, Speak, Ui } from '@hs/web';
import { Api } from '../core/api';

/** "Help" on every screen: the executive calls the vendor back and already sees which job it is about. */
@Component({
  selector: 'hs-help',
  imports: [IonModal, Icon, Speak],
  template: `
    <ion-modal class="talk" [isOpen]="ui.talkOpen()" (didDismiss)="closed()">
      <ng-template>
        <div class="sheet stack center">
          <span class="art" [class.ok]="sent()"><hs-icon [name]="sent() ? 'check' : 'headset'" [size]="40" /></span>
          <div class="row mid"><h2>{{ i.t(sent() ? 'talk.done' : 'talk.title') }}</h2><hs-speak [text]="i.t(sent() ? 'talk.done' : 'talk.title')" /></div>
          <p class="muted">{{ i.t(sent() ? 'talk.done_body' : 'help.body') }}</p>
          @if (!sent()) { <button type="button" class="btn block" [disabled]="busy()" (click)="ask()">{{ i.t('talk.call_me') }}</button> }
          <button type="button" class="btn quiet block" (click)="ui.talkOpen.set(false)">{{ i.t('common.close') }}</button>
        </div>
      </ng-template>
    </ion-modal>
  `,
  styles: `.sheet { padding: 24px 18px calc(18px + env(safe-area-inset-bottom)); } .art { color: var(--brinjal); } .ok { color: var(--go); } .mid { justify-content: center; }`,
})
export class Help {
  protected readonly i = inject(I18n);
  protected readonly ui = inject(Ui);
  protected readonly busy = signal(false);
  protected readonly sent = signal(false);
  private readonly api = inject(Api);

  protected async ask(): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.help({ screen: location.pathname });
      this.sent.set(true);
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected closed(): void {
    this.ui.talkOpen.set(false);
    this.sent.set(false);
  }
}
