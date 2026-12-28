import { Component, computed, inject, signal } from '@angular/core';
import { NavController } from '@ionic/angular';
import { Art, I18n, Icon, iconFor, Speak, Ui } from '@hs/web';
import { Api } from '../core/api';
import { Work } from '../core/work';

/** A new job fills the whole screen: what, where, when, how much, and two buttons. */
@Component({
  selector: 'hs-offer',
  imports: [Art, Icon, Speak],
  template: `
    @if (work.offer(); as o) {
      <div class="full" role="alertdialog" aria-modal="true" [attr.aria-label]="i.t('offer.new')">
                <div class="body">
          <div class="row"><h1 class="grow">{{ i.t('offer.new') }}</h1><hs-speak [always]="true" [text]="work.offerSpeech(o)" /><b class="num left" [style.--p]="part()"><span>{{ work.secondsLeft() }}</span></b></div>
          <p class="earn"><span>{{ i.t('offer.you_get') }}</span><b class="num">{{ i.money(o.earningsPaise) }}</b></p>
          <div class="facts">
            @for (x of o.items; track x.variantId) { <div class="row"><hs-art [name]="icon(x.variantId)" [size]="72" /><b>{{ x.name }} × {{ x.qty }}</b></div> }
            <div class="row"><hs-icon name="pin" [size]="28" /><b>{{ o.area.area }}, {{ o.area.city }}</b></div>
            <div class="row"><hs-icon name="clock" [size]="28" /><span><b>{{ i.date(o.slotStart, { weekday: 'long', day: 'numeric', month: 'long' }) }}</b><br />{{ i.slot(o.slotStart, o.slotEnd) }}@if (o.days) { <br />{{ i.t('slot.days', { n: o.days }) }} }</span></div>
            @if (o.kind === 'REVISIT') { <div class="row"><hs-icon name="tool" [size]="28" /><b>{{ i.t('job.again') }}</b></div> }
          </div>
        </div>
        <div class="acts">
          <button type="button" class="no" [disabled]="busy()" (click)="reject()"><hs-icon name="cross" [size]="24" />{{ i.t('offer.no') }}</button>
          <button type="button" class="yes" [disabled]="busy()" (click)="accept()"><hs-icon name="check" [size]="26" />{{ i.t('offer.yes') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    @property --p { syntax: '<number>'; inherits: true; initial-value: 1; }
    .full { position: fixed; inset: 0; z-index: 60000; background: var(--hero); color: #fff; display: flex; flex-direction: column; animation: in 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.2); } @keyframes in { from { transform: translateY(40px); opacity: 0; } }
    .body { flex: 1; overflow: auto; width: 100%; max-width: 560px; margin: 0 auto; padding: calc(22px + env(safe-area-inset-top)) 18px 22px; display: grid; gap: 20px; align-content: start; }
    .left { width: 76px; height: 76px; flex: none; border-radius: 50%; display: grid; place-items: center; font-size: 1.5em; background: conic-gradient(var(--turmeric) calc(var(--p) * 360deg), rgb(255 255 255 / 0.16) 0); transition: --p 0.5s linear; } .left span { width: 62px; height: 62px; border-radius: 50%; display: grid; place-items: center; background: var(--brinjal-deep); }
    .earn { background: rgb(255 255 255 / 0.1); border: 1px solid rgb(255 255 255 / 0.22); border-radius: 24px; padding: 18px 22px; display: grid; gap: 2px; font-weight: 500; } .earn b { font-family: var(--display); font-size: 3.4em; font-weight: 800; line-height: 1.1; }
    .facts { display: grid; gap: 16px; font-size: 1.12em; }
    .acts { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); gap: 12px; width: 100%; max-width: 560px; margin: 0 auto; padding: 14px 18px calc(18px + env(safe-area-inset-bottom)); }
    .acts button { min-height: 84px; padding: 10px 4px; min-width: 0; line-height: 1.2; overflow-wrap: anywhere; border: 0; border-radius: 22px; font-weight: 600; font-size: 1.15em; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; }
    .no { background: rgb(255 255 255 / 0.12); color: #fff; } .yes { background: linear-gradient(135deg, #34d399, #0f9f63); color: #04271c; box-shadow: 0 20px 40px -16px #0f9f63; }
  `,
})
export class OfferScreen {
  protected readonly i = inject(I18n);
  protected readonly work = inject(Work);
  protected readonly busy = signal(false);
  protected readonly part = computed(() => Math.min(1, this.work.secondsLeft() / 60));
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);
  private readonly nav = inject(NavController);

  protected icon(variantId: string): string {
    const s = this.work.services().find((x) => x.variants.some((v) => v.id === variantId));
    return iconFor(s?.variants.find((v) => v.id === variantId)?.code ?? '', s?.code ?? '');
  }

  protected async accept(): Promise<void> {
    this.busy.set(true);
    try {
      const { orderId } = await this.api.accept(this.work.offer()!.offerId);
      this.work.closeOffer();
      this.ui.show(this.i.t('offer.accepted'));
      await this.nav.navigateForward(['/job', orderId]);
    } catch (e) {
      this.work.closeOffer();
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async reject(): Promise<void> {
    const o = this.work.offer()!;
    this.work.closeOffer();
    await this.api.reject(o.offerId).catch(() => undefined);
  }
}
