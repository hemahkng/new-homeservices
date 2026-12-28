import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref, NavController } from '@ionic/angular';
import type { Lang } from '@hs/shared';
import { Bar, DeleteAccount, I18n, Icon, LANGS, Prefs, Session, Voice } from '@hs/web';
import { Work } from '../core/work';
import { needsNew } from './papers';

@Component({
  imports: [IonContent, RouterLink, IonRouterLinkWithHref, Bar, Icon, DeleteAccount],
  template: `
    <hs-bar [title]="i.t('tab.me')" />
    <ion-content>
      <div class="wrap wide">
        @if (work.me(); as m) {
          <div class="who card"><span class="face" aria-hidden="true">{{ letters(m.name) }}</span><h1 class="grow">{{ m.name }}</h1>@if (m.ratingCount) { <span class="row"><hs-icon name="star" [size]="24" /><b class="num">{{ m.rating.toFixed(1) }}</b></span> }</div>
          <div class="links"><a class="card row link" routerLink="/skills"><hs-icon name="tool" [size]="26" /><span class="grow"><b>{{ i.t('me.skills') }}</b><br /><span class="muted">{{ i.t('me.skills_n', { n: m.skills.length }) }}</span></span><hs-icon name="next" [size]="20" /></a>
          <a class="card row link" routerLink="/town"><hs-icon name="pin" [size]="26" /><span class="grow"><b>{{ i.t('town.title') }}</b><br /><span class="muted">{{ m.move ? m.move.org + ' · ' + i.t('town.' + m.move.status) : i.t('town.sub') }}</span></span><hs-icon name="next" [size]="20" /></a>
          <a class="card row link" routerLink="/papers"><hs-icon name="list" [size]="26" /><span class="grow"><b>{{ i.t('papers.title') }}</b><br /><span class="muted" [class.late]="soon()">{{ i.t(soon() ? 'papers.soon' : 'papers.sub') }}</span></span><hs-icon name="next" [size]="20" /></a>
          @if (m.payout; as p) { <div class="card row"><hs-icon name="cash" [size]="26" /><span class="grow"><b>{{ i.t('me.payout') }}</b><br /><span class="muted">{{ p.hint }}</span></span></div> }</div>
        }
        <section class="stack"><h2>{{ i.t('account.lang') }}</h2><div class="langs">
          @for (l of langs; track l.code) { <button type="button" [lang]="l.code" [class.on]="prefs.lang() === l.code" [attr.aria-pressed]="prefs.lang() === l.code" (click)="lang(l.code, l.name)">{{ l.name }}</button> }
        </div></section>
        <button type="button" role="switch" class="card row tgl" [attr.aria-checked]="prefs.voiceMode()" (click)="voiceMode()"><hs-icon name="ear" [size]="26" /><span class="grow"><b>{{ i.t('account.voice') }}</b><br /><span class="muted">{{ i.t('account.voice_sub') }}</span></span><span class="sw" [class.on]="prefs.voiceMode()"></span></button>
        <button type="button" class="btn danger" (click)="logout()">{{ i.t('account.logout') }}</button>
        <hs-delete-account (gone)="out()" />
      </div>
    </ion-content>
  `,
  styles: `
    .who { display: flex; align-items: center; gap: 16px; padding: 18px; } .who h1 { min-width: 0; } .face { width: 64px; height: 64px; flex: none; border-radius: 50%; display: grid; place-items: center; background: var(--brinjal); color: #fff; font-family: var(--display); font-size: 24px; font-weight: 750; } .who .row hs-icon { color: var(--star); --solid: currentColor; }
    .links { display: grid; gap: 12px; } .links hs-icon:first-child { width: 48px; height: 48px; display: grid; place-items: center; border-radius: 13px; background: var(--brinjal-soft); }
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) { hs-bar { display: none; } .links { grid-template-columns: 1fr 1fr; gap: 16px; } .who { padding: 26px; } .face { width: 84px; height: 84px; font-size: 32px; } .btn.danger { justify-self: start; } }
    .row > .row hs-icon { color: var(--star); --solid: currentColor; } .late { color: var(--bad); font-weight: 600; } hs-icon { color: var(--brinjal); } .link { color: var(--ink); text-decoration: none; } .langs { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; }
    .langs button { min-height: 58px; border-radius: 12px; border: 1px solid var(--line); background: var(--card); font-weight: 600; } .langs .on { background: var(--brinjal); border-color: var(--brinjal); color: #fff; }
    .tgl { width: 100%; text-align: left; } .sw { width: 54px; height: 32px; border-radius: 16px; background: var(--edge); position: relative; } .sw::after { content: ''; position: absolute; left: 4px; top: 4px; width: 24px; height: 24px; border-radius: 50%; background: #fff; transition: transform 0.15s; } .sw.on { background: var(--go); } .sw.on::after { transform: translateX(22px); }
  `,
})
export class MePage {
  protected readonly i = inject(I18n);
  protected readonly prefs = inject(Prefs);
  protected readonly work = inject(Work);
  protected readonly langs = LANGS;
  private readonly session = inject(Session);
  private readonly voice = inject(Voice);
  private readonly nav = inject(NavController);

  protected readonly soon = computed(() => this.work.me()?.documents.some((d) => d.status === 'REJECTED' || needsNew(d.expiresOn)) ?? false);

  ionViewWillEnter(): void {
    void this.work.loadMe().catch(() => undefined);
  }

  protected letters(name: string | null): string {
    return (name ?? '').split(' ').slice(0, 2).map((w) => w[0] ?? '').join('');
  }

  protected lang(code: Lang, name: string): void {
    this.prefs.lang.set(code);
    void this.voice.say(name, code);
    void this.session.saveProfile({ lang: code }).catch(() => undefined);
  }

  protected voiceMode(): void {
    const on = !this.prefs.voiceMode();
    this.prefs.voiceMode.set(on);
    if (on) void this.voice.say(this.i.t('account.voice'));
    void this.session.saveProfile({ voiceMode: on }).catch(() => undefined);
  }

  /** Offline first: no offers to a phone nobody is logged in on. */
  protected async logout(): Promise<void> {
    await this.work.setOnline(false).catch(() => undefined);
    await this.session.logout();
    this.out();
  }

  protected out(): void {
    void this.nav.navigateRoot('/login');
  }
}
