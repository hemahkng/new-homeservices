import { Component, inject, input, output } from '@angular/core';
import { IonHeader, IonToolbar, NavController } from '@ionic/angular';
import { I18n } from './i18n';
import { Prefs } from './prefs';
import { APP } from './session';
import { Ui } from './ui';
import { Voice } from './voice';
import { Icon } from './icon';

/** Tap to hear. Shown everywhere in voice-and-picture mode, or always with [always]. */
@Component({
  selector: 'hs-speak',
  imports: [Icon],
  template: `
    @if (always() || prefs.voiceMode()) {
      <button type="button" (click)="say($event)" [attr.aria-label]="i.t('a11y.listen')"><hs-icon name="speaker" [size]="24" /></button>
    }
  `,
  styles: `button { width: 46px; height: 46px; border-radius: 50%; border: 0; background: var(--brinjal-soft); color: var(--brinjal); display: grid; place-items: center; }`,
})
export class Speak {
  readonly text = input.required<string>();
  readonly always = input(false);
  protected readonly i = inject(I18n);
  protected readonly prefs = inject(Prefs);
  private readonly voice = inject(Voice);
  protected say(e: Event): void {
    e.stopPropagation();
    e.preventDefault();
    void this.voice.say(this.text());
  }
}

/** Top bar: back, title, and "talk to us" on every screen. */
@Component({
  selector: 'hs-bar',
  imports: [IonHeader, IonToolbar, Icon],
  template: `
    <ion-header class="ion-no-border">
      <ion-toolbar>
        <div class="bar">
          @if (back()) {
            <button type="button" class="ib" (click)="goBack()" [attr.aria-label]="i.t('a11y.back')"><hs-icon name="back" [size]="24" /></button>
          }
          <h2 class="grow">{{ title() }}</h2>
          @if (app.kind !== 'staff') { <button type="button" class="talk" (click)="ui.talkOpen.set(true)">
            <hs-icon name="headset" [size]="24" /><span>{{ i.t('talk.short') }}</span>
          </button> }
        </div>
      </ion-toolbar>
    </ion-header>
  `,
  styles: `
    :host { display: contents; }
    .bar { display: flex; align-items: center; gap: 6px; padding: 0 6px; min-height: 58px; max-width: 696px; margin: 0 auto; }
    h2 { padding-left: 8px; font-size: 18px; }
    .ib { width: 46px; height: 46px; background: none; border: 0; color: var(--ink); display: grid; place-items: center; border-radius: 50%; } .ib:hover { background: var(--paper); }
    .talk { display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 4px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--brinjal); font-weight: 600; font-size: 14px; }
  `,
})
export class Bar {
  readonly title = input('');
  /** Where back goes when there is no history (opened from a link). */
  readonly back = input<string | null>(null);
  protected readonly i = inject(I18n);
  protected readonly ui = inject(Ui);
  protected readonly app = inject(APP);
  private readonly nav = inject(NavController);
  protected goBack(): void {
    if (history.length > 1 && history.state?.navigationId > 1) this.nav.back();
    else void this.nav.navigateBack(this.back()!);
  }
}

@Component({
  selector: 'hs-qty',
  imports: [Icon],
  template: `
    @if (qty() === 0) {
      <button type="button" class="add" (click)="change.emit(1)" [attr.aria-label]="i.t('cart.add') + ' ' + label()">{{ i.t('cart.add') }}</button>
    } @else {
      <div class="step" role="group" [attr.aria-label]="label()">
        <button type="button" (click)="change.emit(qty() - 1)" [attr.aria-label]="i.t('a11y.less')"><hs-icon name="minus" [size]="20" /></button>
        <span class="num" aria-live="polite">{{ qty() }}</span>
        <button type="button" (click)="change.emit(qty() + 1)" [attr.aria-label]="i.t('a11y.more')"><hs-icon name="plus" [size]="20" /></button>
      </div>
    }
  `,
  styles: `
    .add { min-height: 42px; min-width: 88px; padding: 6px 14px; border: 1px solid var(--brinjal); border-radius: 8px; background: var(--card); color: var(--brinjal); font-weight: 600; }
    .step { display: flex; align-items: center; border-radius: 8px; background: var(--brinjal); color: #fff; }
    .step button { width: 40px; height: 42px; border: 0; background: none; color: inherit; display: grid; place-items: center; }
    .step span { min-width: 22px; text-align: center; }
  `,
})
export class Qty {
  readonly qty = input.required<number>();
  readonly label = input('');
  readonly change = output<number>();
  protected readonly i = inject(I18n);
}

