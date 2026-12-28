import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonModal } from '@ionic/angular';
import { I18n, Icon, Prefs, Session, Speak, store, Ui } from '@hs/web';
import { Api } from '../core/api';
import { Shop } from '../core/shop';

/** "Talk to us": leaves a call-back request with what the customer was looking at. Works without login. */
@Component({
  selector: 'hs-talk',
  imports: [IonModal, FormsModule, Icon, Speak],
  template: `
    <ion-modal class="talk" [isOpen]="ui.talkOpen()" (didDismiss)="closed()">
      <ng-template>
        <div class="sheet">
          @if (!sent()) {
            <div class="row">
              <span class="disc"><hs-icon name="headset" [size]="24" /></span>
              <h2 class="grow">{{ i.t('talk.title') }}</h2>
              <hs-speak [text]="i.t('talk.title') + '. ' + i.t('talk.body')" />
            </div>
            <p>{{ i.t('talk.body') }}</p>
            <form class="stack" (ngSubmit)="send()">
              <label class="field">
                <span>{{ i.t('login.mobile') }}</span>
                <input name="mobile" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" [(ngModel)]="mobile" />
              </label>
              <button class="btn block" [disabled]="busy() || !valid()">{{ i.t('talk.call_me') }}</button>
              <button type="button" class="btn quiet block" (click)="ui.talkOpen.set(false)">{{ i.t('common.close') }}</button>
            </form>
          } @else {
            <div class="center stack">
              <span class="done"><hs-icon name="check" [size]="40" /></span>
              <h2>{{ i.t('talk.done') }}</h2>
              <p class="muted">{{ i.t('talk.done_body') }}</p>
              <button type="button" class="btn block" (click)="ui.talkOpen.set(false)">{{ i.t('common.close') }}</button>
            </div>
          }
        </div>
      </ng-template>
    </ion-modal>
  `,
  styles: `
    .sheet { padding: 22px 18px calc(18px + env(safe-area-inset-bottom)); display: grid; gap: 14px; }
    .disc { width: 58px; height: 58px; border-radius: 50%; background: var(--brinjal-soft); color: var(--brinjal); display: grid; place-items: center; }
    .done { color: var(--go); }
  `,
})
export class TalkToUs {
  protected readonly i = inject(I18n);
  protected readonly ui = inject(Ui);
  private readonly api = inject(Api);
  private readonly prefs = inject(Prefs);
  private readonly shop = inject(Shop);
  private readonly session = inject(Session);
  protected readonly mobile = signal(store.get('mobile', ''));
  protected readonly busy = signal(false);
  protected readonly sent = signal(false);
  protected readonly valid = computed(() => /^(\+?91)?[6-9]\d{9}$/.test(this.mobile().replace(/[\s-]/g, '')));

  protected async send(): Promise<void> {
    const area = this.prefs.area();
    if (!area || !this.valid() || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.callMeBack({
        mobile: this.mobile(),
        name: this.session.user()?.name ?? undefined,
        lang: this.prefs.lang(),
        lat: area.lat,
        lng: area.lng,
        context: { screen: location.pathname, voiceMode: this.prefs.voiceMode(), cart: this.shop.lines().map((l) => ({ variantId: l.variant.id, code: l.variant.code, qty: l.qty })) },
      });
      store.set('mobile', this.mobile());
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
