import { Component, inject, signal } from '@angular/core';
import { IonContent, NavController } from '@ionic/angular';
import type { Lang } from '@hs/shared';
import { I18n } from './i18n';
import { LANGS, Prefs } from './prefs';
import { APP, Session } from './session';
import { Voice } from './voice';
import { Icon } from './icon';
import { Art } from './art';

/** Tap a language once to hear it, again to choose it. Then: can you read? No reading needed on either step. */
@Component({
  imports: [IonContent, Icon, Art],
  template: `
    <ion-content>
      <div class="split"><div class="shot" aria-hidden="true"><hs-art name="hero" [fill]="true" [now]="true" sizes="(min-width: 640px) 60vw, 100vw" /></div>
        <aside aria-hidden="true"><div class="name"><hs-icon name="brand" [size]="30" /><b>{{ i.t('app.name') }}</b></div></aside>
        <div class="pane">
          @if (step() === 'lang') {
            <h1>{{ i.t('welcome.lang') }}</h1>
            <div class="langs">
              @for (l of langs; track l.code) {
                <button type="button" [lang]="l.code" [class.on]="picked() === l.code" [attr.aria-pressed]="picked() === l.code" (click)="pick(l.code, l.name)"><span class="glyph" aria-hidden="true">{{ glyph[l.code] }}</span><span class="grow">{{ l.name }}</span>@if (picked() === l.code) { <hs-icon name="check" [size]="22" /> } @else { <hs-icon class="hear" name="speaker" [size]="20" /> }</button>
              }
            </div>
            <button type="button" class="btn block" [disabled]="!picked()" (click)="toMode()">{{ i.t('common.next') }}</button>
          } @else {
            <h1>{{ i.t('welcome.read') }}</h1>
            <div class="modes">
              <button type="button" (click)="choose(false)"><span class="ic"><hs-icon name="book" [size]="30" /></span><span class="grow"><b>{{ i.t('welcome.read_yes') }}</b><br /><span class="muted">{{ i.t('welcome.read_yes_sub') }}</span></span><hs-icon name="next" [size]="22" /></button>
              <button type="button" (click)="choose(true)"><span class="ic"><hs-icon name="speaker" [size]="30" /></span><span class="grow"><b>{{ i.t('welcome.read_no') }}</b><br /><span class="muted">{{ i.t('welcome.read_no_sub') }}</span></span><hs-icon name="next" [size]="22" /></button>
            </div>
          }
        </div>
      </div>
    </ion-content>
  `,
  styles: `
    .split { position: relative; min-height: 100%; display: grid; grid-template: 34vh 1fr / minmax(0, 1fr); background: var(--card); }
    .shot { position: absolute; inset: 0 0 auto; height: calc(34vh + 28px); --at: 30% 12%; }
    aside { position: relative; padding: calc(16px + env(safe-area-inset-top)) 18px 0; }
    .name { display: inline-flex; align-items: center; gap: 10px; padding: 8px 16px 8px 12px; border-radius: 14px; background: #fff; color: var(--brinjal-deep); font-size: 18px; font-family: var(--display); box-shadow: 0 8px 24px -10px rgb(0 0 0 / 0.45); } .name hs-icon { color: var(--brinjal); }
    .pane { position: relative; width: 100%; max-width: 560px; margin: 0 auto; padding: 26px 20px calc(24px + env(safe-area-inset-bottom)); display: grid; gap: 20px; align-content: start; background: var(--card); border-radius: 26px 26px 0 0; }
    .langs { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
    .langs button, .modes button { display: flex; align-items: center; gap: 10px; border: 1px solid var(--line); background: var(--card); text-align: left; transition: border-color 0.12s, box-shadow 0.12s; }
    .langs button { min-height: 58px; padding: 8px 10px; border-radius: 14px; font-size: 17px; font-weight: 500; } .langs button:hover, .modes button:hover { border-color: var(--brinjal); }
    .glyph { width: 40px; height: 40px; flex: none; display: grid; place-items: center; border-radius: 11px; background: var(--brinjal-soft); color: var(--brinjal); font-size: 21px; font-weight: 700; line-height: 1; }
    .langs .grow { min-width: 0; } .langs .hear { color: var(--edge); } .langs .on { border-color: var(--brinjal); box-shadow: inset 0 0 0 1px var(--brinjal); background: var(--brinjal-soft); font-weight: 600; color: var(--brinjal-deep); } .on .glyph { background: var(--brinjal); color: #fff; }
    .modes { display: grid; gap: 12px; } .modes button { gap: 16px; padding: 16px; border-radius: 16px; }
    .ic { width: 56px; height: 56px; flex: none; display: grid; place-items: center; border-radius: 14px; background: var(--brinjal-soft); color: var(--brinjal); }
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) {
      .split { grid-template: minmax(0, 1fr) / minmax(0, 1.15fr) minmax(340px, 1fr); align-items: center; }
      .shot { inset: 0 auto 0 0; width: 53.5%; height: 100%; --at: 4% 30%; } aside { align-self: start; padding: clamp(16px, 4vh, 36px); } .name { font-size: clamp(17px, 2.6vh, 22px); }
      .pane { max-width: 520px; padding: clamp(14px, 4vh, 40px) clamp(18px, 3vw, 44px); gap: clamp(12px, 2.8vh, 26px); border-radius: 0; } h1 { font-size: clamp(20px, 4.4vh, 34px); }
      .langs button { min-height: clamp(50px, 8.4vh, 70px); font-size: clamp(15px, 2.3vh, 19px); gap: 8px; } .glyph { width: 36px; height: 36px; font-size: 19px; }
    }
  `,
})
export class WelcomePage {
  protected readonly i = inject(I18n);
  protected readonly langs = LANGS;
  /** The first letter people of each language learn: found faster than a word. */
  protected readonly glyph: Record<string, string> = { ta: 'அ', te: 'అ', kn: 'ಅ', ml: 'അ', hi: 'अ', en: 'A' };
  protected readonly step = signal<'lang' | 'mode'>('lang');
  protected readonly picked = signal<Lang | null>(null);
  private readonly prefs = inject(Prefs);
  private readonly app = inject(APP);
  private readonly voice = inject(Voice);
  private readonly session = inject(Session);
  private readonly nav = inject(NavController);

  protected pick(code: Lang, name: string): void {
    if (this.picked() === code) return this.toMode();
    this.picked.set(code);
    this.prefs.lang.set(code);
    void this.voice.say(name, code);
  }

  protected toMode(): void {
    this.step.set('mode');
    void this.i.load(this.prefs.lang()).then(() => this.voice.say(this.i.t('welcome.read')));
  }

  protected choose(voiceMode: boolean): void {
    this.prefs.voiceMode.set(voiceMode);
    this.prefs.welcomed.set(true);
    void this.session.saveProfile({ lang: this.prefs.lang(), voiceMode }).catch(() => undefined);
    void this.nav.navigateRoot(this.app.afterWelcome());
  }
}
