import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { I18n, Icon, Speak, Ui } from '@hs/web';
import { IonContent } from '@ionic/angular';
import { Api } from '../core/api';
import { PayInfo } from '../core/models';
import { Pay } from '../core/pay';

/** Opened by the QR code on the vendor's phone or the link in an SMS. No login: it only shows an amount and takes the payment. */
@Component({
  imports: [IonContent, Icon, Speak, RouterLink],
  template: `
    <ion-content>
      <div class="wrap page">
        @if (info(); as p) {
          <section class="card box stack">
            @if (p.amountPaise > 0) {
              <span class="muted">{{ p.branch }} · {{ p.orderNo }}</span>
              <h2>{{ i.t('order.to_pay') }}</h2>
              <b class="num sum">{{ i.money(p.amountPaise) }}</b><hs-speak [text]="i.t('order.to_pay') + ', ' + i.t('say.rupees', { n: p.amountPaise / 100 })" />
              <button type="button" class="btn sun block" [disabled]="busy()" (click)="pay()"><hs-icon name="phone" [size]="24" />{{ i.t('order.pay_now') }}</button>
              <p class="muted">{{ i.t('pay.how') }}</p>
            } @else {
              <span class="ok"><hs-icon name="check" [size]="44" /></span><h1>{{ i.t('order.paid_thanks') }}</h1>
              @if (p.paidPaise) { <b class="num sum">{{ i.money(p.paidPaise) }}</b> }<span class="muted">{{ p.branch }} · {{ p.orderNo }}</span>
            }
          </section>
        } @else if (failed()) { <section class="card box stack"><h2>{{ i.t('pay.bad') }}</h2><a class="btn light" routerLink="/">{{ i.t('app.name') }}</a></section> }
      </div>
    </ion-content>
  `,
  styles: `
    .page { min-height: 100%; display: grid; align-content: center; } .box { justify-items: center; text-align: center; padding: 32px 20px; }
    .sum { font-size: 3em; line-height: 1.15; } .btn { max-width: 380px; width: 100%; } .ok { width: 84px; height: 84px; display: grid; place-items: center; border-radius: 50%; background: var(--go-soft); color: var(--go); }
  `,
})
export class PayPage {
  protected readonly i = inject(I18n);
  protected readonly info = signal<PayInfo | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  private readonly api = inject(Api);
  private readonly payment = inject(Pay);
  private readonly ui = inject(Ui);
  private readonly token = inject(ActivatedRoute).snapshot.params['token'] as string;

  ionViewWillEnter(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.info.set(await this.api.linkInfo(this.token));
    } catch (e) {
      if (!this.info()) this.failed.set(true);
      else this.ui.error(e);
    }
  }

  protected async pay(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.ui.begin();
    try {
      await this.payment.openLink(this.token, await this.api.linkPay(this.token), this.info()!.branch);
      await this.load();
    } catch (e) {
      this.ui.error(e);
      void this.load();
    } finally {
      this.busy.set(false);
    }
  }
}
