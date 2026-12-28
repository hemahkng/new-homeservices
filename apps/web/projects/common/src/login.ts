import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { IonContent, NavController } from '@ionic/angular';
import { I18n } from './i18n';
import { store } from './prefs';
import { APP, Session } from './session';
import { Ui } from './ui';
import { Voice } from './voice';
import { Icon } from './icon';
import { Art } from './art';
import { Bar, Speak } from './parts';

@Component({
  imports: [Art, IonContent, FormsModule, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="i.t('login.title')" [back]="back" />
    <ion-content>
      <div class="split"><div class="shot" aria-hidden="true"><hs-art name="hero" [fill]="true" [now]="true" sizes="(min-width: 640px) 60vw, 100vw" /></div><aside></aside>
      <div class="wrap">
        @switch (step()) {
          @case ('mobile') {
            <div class="row"><h1 class="grow">{{ i.t('login.ask_mobile') }}</h1><hs-speak [text]="i.t('login.ask_mobile')" /></div>
            <form class="stack" (ngSubmit)="send('SMS')">
              <label class="field"><span>{{ i.t('login.mobile') }}</span>
                <input class="big" name="mobile" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" [(ngModel)]="mobile" /></label>
              <button class="btn block" [disabled]="busy() || !mobileOk()">{{ i.t('login.send') }}</button>
              <button type="button" class="btn light block" [disabled]="busy() || !mobileOk()" (click)="send('VOICE')"><hs-icon name="speaker" [size]="24" />{{ i.t('login.voice') }}</button>
            </form>
          }
          @case ('code') {
            <div class="row"><h1 class="grow">{{ i.t('login.ask_code') }}</h1><hs-speak [text]="i.t('login.ask_code')" /></div>
            <p class="muted">{{ i.t('login.sent_to', { m: mobile() }) }}</p>
            <form class="stack" (ngSubmit)="verify()">
              <label class="field"><span>{{ i.t('login.code') }}</span>
                <input class="big code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" [ngModel]="code()" (ngModelChange)="typed($event)" /></label>
              <button class="btn block" [disabled]="busy() || code().length !== 6">{{ i.t('login.verify') }}</button>
              @if (devCode()) { <button type="button" class="note small" (click)="typed(devCode())">Development only – test code {{ devCode() }}</button> }
              <button type="button" class="btn quiet block" [disabled]="busy() || wait() > 0" (click)="send('SMS')">{{ wait() > 0 ? i.t('login.resend_in', { n: wait() }) : i.t('login.resend') }}</button>
              <button type="button" class="btn quiet block" (click)="step.set('mobile')">{{ i.t('login.change') }}</button>
            </form>
          }
          @case ('name') {
            <h1>{{ i.t('login.ask_name') }}</h1>
            <form class="stack" (ngSubmit)="saveName()">
              <label class="field"><span>{{ i.t('login.name') }}</span><input name="name" autocomplete="name" maxlength="80" [(ngModel)]="name" /></label>
              <button class="btn block" [disabled]="busy()">{{ i.t('common.next') }}</button>
            </form>
          }
        }
      </div>
      </div>
    </ion-content>
  `,
  styles: `
    .split { position: relative; min-height: 100%; display: grid; grid-template: 24vh 1fr / minmax(0, 1fr); background: var(--card); }
    .shot { position: absolute; inset: 0 0 auto; height: calc(24vh + 28px); --at: 30% 12%; }
    .wrap { position: relative; width: 100%; max-width: 560px; padding: 28px 22px 32px; background: var(--card); border-radius: 26px 26px 0 0; }
    .field input { font-size: 1.25em; min-height: 56px; font-weight: 600; letter-spacing: 0.03em; } .field .code { letter-spacing: 0.3em; text-align: center; }
    button.note { border: 0; text-align: center; }
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) {
      .split { grid-template: minmax(0, 1fr) / minmax(0, 1.15fr) minmax(320px, 1fr); align-items: center; }
      .shot { inset: 0 auto 0 0; width: 53.5%; height: 100%; --at: 4% 30%; }
      .wrap { max-width: 500px; padding: clamp(14px, 4vh, 40px) clamp(18px, 3vw, 44px); border-radius: 0; } h1 { font-size: clamp(20px, 4.4vh, 34px); }
    }
  `,
})
export class LoginPage {
  protected readonly i = inject(I18n);
  protected readonly step = signal<'mobile' | 'code' | 'name'>('mobile');
  protected readonly mobile = signal(store.get('mobile', ''));
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly devCode = signal('');
  protected readonly busy = signal(false);
  protected readonly wait = signal(0);
  protected readonly mobileOk = computed(() => /^(\+?91)?[6-9]\d{9}$/.test(this.mobile().replace(/[\s-]/g, '')));
  private readonly session = inject(Session);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);
  private readonly nav = inject(NavController);
  private readonly next = safeNext(inject(ActivatedRoute).snapshot.queryParams['next'], inject(APP).afterLogin);
  protected readonly back = inject(APP).kind === 'customer' ? '/cart' : null;
  private timer?: ReturnType<typeof setInterval>;

  ionViewDidEnter(): void {
    this.voice.prompt(this.i.t('login.ask_mobile'));
  }

  ionViewWillLeave(): void {
    clearInterval(this.timer);
  }

  protected async send(channel: 'SMS' | 'VOICE'): Promise<void> {
    if (!this.mobileOk() || this.busy()) return;
    this.busy.set(true);
    try {
      const r = await this.session.sendOtp(this.mobile(), channel);
      store.set('mobile', this.mobile());
      this.devCode.set(r.devCode ?? '');
      this.code.set('');
      this.step.set('code');
      this.voice.prompt(this.i.t('login.ask_code'));
      this.countdown();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected typed(value: string): void {
    this.code.set(value.replace(/\D/g, '').slice(0, 6));
    if (this.code().length === 6) void this.verify();
  }

  protected async verify(): Promise<void> {
    if (this.busy() || this.code().length !== 6) return;
    this.busy.set(true);
    try {
      const me = await this.session.verifyOtp(this.mobile(), this.code());
      this.ui.message.set(null);
      if (me.name) this.done();
      else this.step.set('name');
    } catch (e) {
      this.code.set('');
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async saveName(): Promise<void> {
    this.busy.set(true);
    try {
      if (this.name().trim()) await this.session.saveProfile({ name: this.name().trim() });
      this.done(); // the name is optional
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  private done(): void {
    void this.nav.navigateRoot(this.next);
  }

  private countdown(): void {
    clearInterval(this.timer);
    this.wait.set(30);
    this.timer = setInterval(() => {
      this.wait.update((n) => n - 1);
      if (this.wait() <= 0) clearInterval(this.timer);
    }, 1000);
  }
}

/** Only paths inside this app; a crafted link cannot send the user elsewhere after login. */
function safeNext(next: unknown, fallback: string): string {
  return typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : fallback;
}
