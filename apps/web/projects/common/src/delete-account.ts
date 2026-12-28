import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, output, signal } from '@angular/core';
import { IonAlert } from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { I18n } from './i18n';
import { API, APP, Session } from './session';
import { Ui } from './ui';
import { Voice } from './voice';

/** The app stores require this inside every app that has accounts. The server refuses while work or money is open. */
@Component({
  selector: 'hs-delete-account',
  imports: [IonAlert],
  template: `
    <button type="button" class="btn quiet del" [disabled]="busy()" (click)="ask()">{{ i.t('del.button') }}</button>
    <ion-alert [isOpen]="asking()" [header]="i.t('del.sure')" [message]="text()" [buttons]="buttons()" (didDismiss)="asking.set(false)" />
  `,
  styles: `:host { display: grid; } .del { color: var(--bad); }`,
})
export class DeleteAccount {
  readonly gone = output<void>();
  protected readonly i = inject(I18n);
  protected readonly asking = signal(false);
  protected readonly busy = signal(false);
  protected readonly text = computed(() => this.i.t(this.app.kind === 'vendor' ? 'del.vendor' : 'del.customer'));
  protected readonly buttons = computed(() => [
    { text: this.i.t('del.no'), role: 'cancel' },
    { text: this.i.t('del.yes'), role: 'destructive', handler: () => void this.go() },
  ]);
  private readonly app = inject(APP);
  private readonly http = inject(HttpClient);
  private readonly session = inject(Session);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);

  protected ask(): void {
    this.voice.prompt(`${this.i.t('del.sure')} ${this.text()}`);
    this.asking.set(true);
  }

  private async go(): Promise<void> {
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post(`${API}/auth/me/delete`, {}));
      await this.session.logout();
      this.ui.show(this.i.t('del.done'));
      this.gone.emit();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
