import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NavController } from '@ionic/angular';
import type { Permission } from '@hs/shared';
import { I18n, Icon, Prefs, Session, Ui } from '@hs/web';
import { Office } from '../core/office';

const GROUPS = ['daily', 'people', 'shop', 'money', 'setup'];
const MENU: { path: string; group: string; icon: string; perms: Permission[] }[] = [
  { path: 'today', group: 'daily', icon: 'dashboard', perms: [] },
  { path: 'book', group: 'daily', icon: 'booking', perms: ['order.create'] },
  { path: 'calls', group: 'daily', icon: 'headset', perms: ['lead.manage'] },
  { path: 'orders', group: 'daily', icon: 'list', perms: ['order.view'] },
  { path: 'complaints', group: 'daily', icon: 'complaint', perms: ['complaint.manage'] },
  { path: 'approvals', group: 'daily', icon: 'approval', perms: ['order.override.approve'] },
  { path: 'vendors', group: 'people', icon: 'people', perms: ['vendor.view'] },
  { path: 'catalog', group: 'shop', icon: 'catalog', perms: ['catalog.manage'] },
  { path: 'prices', group: 'shop', icon: 'price', perms: ['catalog.price.local', 'catalog.manage'] },
  { path: 'coupons', group: 'shop', icon: 'offer', perms: ['catalog.price.local', 'catalog.manage'] },
  { path: 'money', group: 'money', icon: 'cash', perms: ['finance.view'] },
  { path: 'reports', group: 'money', icon: 'chart', perms: ['finance.view'] },
  { path: 'settings', group: 'setup', icon: 'settings', perms: ['feature.edit', 'feature.edit.allowed'] },
  { path: 'branches', group: 'setup', icon: 'branch', perms: ['org.status', 'org.manage'] },
  { path: 'staff', group: 'people', icon: 'team', perms: ['staff.manage'] },
  { path: 'connections', group: 'setup', icon: 'link', perms: ['org.manage'] },
  { path: 'activity', group: 'setup', icon: 'history', perms: ['audit.view'] },
];

@Component({
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    @if (office.me(); as me) {
      <div class="frame">
        <nav>
          <div class="brand"><img src="icon.svg" width="38" height="38" alt="" /><b>{{ i.t('app.name') }}</b><span>{{ office.isHq() ? i.t('app.hq') : office.org()?.name }}</span></div>
          <div class="links">@for (g of groups(); track g.key) { <span class="cap">{{ i.t('grp.' + g.key) }}</span>@for (m of g.items; track m.path) { <a [routerLink]="'/' + m.path" routerLinkActive="on" (isActiveChange)="$event && show(l)" #l><hs-icon [name]="m.icon" [size]="22" />{{ i.t('menu.' + m.path) }}</a> } }</div>
        </nav>
        <main>
          <header>
            @if (office.isHq()) {
              <label class="row"><span class="small muted">{{ i.t('app.branch') }}</span><select (change)="pick($any($event.target).value)"><option value="" [selected]="!office.picked()">{{ i.t('app.all') }}</option>@for (o of office.orgs(); track o.id) { <option [value]="o.id" [selected]="office.picked() === o.id">{{ o.name }}</option> }</select></label>
            }
            <span class="grow"></span>
            <div class="tabs"><button type="button" lang="en" [class.on]="prefs.lang() !== 'ta'" (click)="prefs.lang.set('en')">English</button><button type="button" lang="ta" [class.on]="prefs.lang() === 'ta'" (click)="prefs.lang.set('ta')">தமிழ்</button></div>
            <span class="face" aria-hidden="true">{{ letters(me.name) }}</span><span class="who"><b>{{ me.name }}</b><span class="small muted">{{ i.t('role.' + me.roles[0].roleKey) }}</span></span>
            <button type="button" class="btn quiet" (click)="logout()">{{ i.t('account.logout') }}</button>
          </header>
          @if (stopped(); as s) { <p class="stop" role="alert"><b>{{ i.t('org.' + s.status) }}</b> {{ s.statusReason }}</p> }
          <router-outlet />
        </main>
      </div>
    } @else if (failed()) {
      <div class="center stack fail"><p>{{ i.t('errors.network') }}</p><button type="button" class="btn" (click)="load()">{{ i.t('common.retry') }}</button><button type="button" class="btn quiet" (click)="logout()">{{ i.t('account.logout') }}</button></div>
    }
  `,
  styles: `
    :host { display: block; height: 100%; background: var(--paper); } .frame { display: grid; grid-template-columns: 236px minmax(0, 1fr); height: 100%; }
    nav { background: var(--card); border-right: 1px solid var(--line); overflow-y: auto; } .brand { display: grid; grid-template-columns: auto 1fr; column-gap: 12px; align-items: center; padding: 18px 18px 12px; } .brand img { grid-row: span 2; } .brand b { font-family: var(--display); font-size: 17px; font-weight: 750; line-height: 1.2; color: var(--brinjal-deep); } .brand span { color: var(--muted); font-size: 13px; }
    .links { display: grid; padding: 0 12px 24px; gap: 2px; } .cap { padding: 14px 12px 4px; font-size: 13px; font-weight: 600; color: var(--muted); } .links a { display: flex; align-items: center; gap: 12px; min-height: 42px; padding: 4px 12px; border-radius: 12px; color: #38445a; text-decoration: none; font-weight: 500; } .links a hs-icon { color: #7b879a; } .links a:hover { background: var(--paper); } .links .on, .links .on:hover { background: var(--brinjal-soft); color: var(--brinjal); font-weight: 600; } .links .on hs-icon { color: var(--brinjal); }
    .face { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--brinjal); color: #fff; font-weight: 700; font-size: 14px; }
    main { overflow: auto; } header { position: sticky; top: 0; z-index: 900; display: flex; align-items: center; gap: 16px; min-height: 58px; padding: 6px 26px; background: var(--card); border-bottom: 1px solid var(--line); } header select { min-height: 38px; padding: 4px 10px; border: 1px solid var(--edge); border-radius: 8px; background: #fff; font: inherit; font-weight: 600; color: var(--ink); }
    .who { display: grid; line-height: 1.2; } .stop { margin: 16px 26px 0; padding: 12px 16px; border-radius: 10px; background: var(--bad-soft); color: var(--bad); } .fail { padding-top: 20vh; justify-items: center; }
    /* A phone: the menu becomes a strip that is pushed sideways; nothing hides under the clock or the home bar */
    @media (max-width: 860px) { .frame { grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); } nav { padding-top: env(safe-area-inset-top); } nav { border-right: 0; border-bottom: 1px solid var(--line); } .brand, .cap, .face { display: none; } .links { display: flex; overflow-x: auto; padding: 8px; scrollbar-width: none; } .links a { flex: none; } main { padding-bottom: env(safe-area-inset-bottom); } header { padding: 6px 10px; gap: 6px; } header label .small { display: none; } header select { max-width: 132px; } .who { display: none; } }
  `,
})
export class Shell {
  protected readonly i = inject(I18n);
  protected readonly office = inject(Office);
  protected readonly prefs = inject(Prefs);
  protected readonly failed = signal(false);
  protected readonly menu = computed(() => MENU.filter((m) => !m.perms.length || m.perms.some((p) => this.office.can(p))));
  protected readonly groups = computed(() => GROUPS.map((key) => ({ key, items: this.menu().filter((m) => m.group === key) })).filter((g) => g.items.length));
  protected letters(name: string | null): string {
    return (name ?? '').split(' ').slice(0, 2).map((w) => w[0] ?? '').join('');
  }
  /** A paused or warned branch sees why, on every page. */
  protected readonly stopped = computed(() => {
    const o = this.office.org();
    return o && ['WARNED', 'PAUSED'].includes(o.status) ? o : null;
  });
  private readonly session = inject(Session);
  private readonly ui = inject(Ui);
  private readonly nav = inject(NavController);

  constructor() {
    if (!this.office.me()) void this.load();
  }

  /** On a phone the open page's name may lie outside the strip. */
  protected show(link: HTMLElement): void {
    link.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      await this.office.load();
    } catch (e) {
      if (!this.session.loggedIn()) return void this.nav.navigateRoot('/login');
      this.failed.set(true);
      this.ui.error(e);
    }
  }

  protected pick(id: string): void {
    this.office.pick(id || null);
    location.reload(); // every list on screen belongs to the old choice
  }

  protected async logout(): Promise<void> {
    await this.session.logout();
    this.office.pick(null);
    this.office.me.set(null);
    location.assign('/login');
  }
}
