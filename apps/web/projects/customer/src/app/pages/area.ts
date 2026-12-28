import { Component, inject, signal } from '@angular/core';
import { IonContent, NavController } from '@ionic/angular';
import { Api } from '../core/api';
import { ServedArea } from '../core/models';
import { Shop } from '../core/shop';
import { I18n, Icon, locate, Prefs, Speak, Ui, Voice } from '@hs/web';

@Component({
  imports: [IonContent, Icon, Speak],
  template: `
    <ion-content>
      <div class="wrap">
        <span class="pin"><hs-icon name="pin" [size]="44" /></span>
        <h1 class="center">{{ i.t('area.title') }}</h1>
        <button type="button" class="btn block" [disabled]="busy()" (click)="here()"><hs-icon name="locate" [size]="22" /> {{ i.t(busy() ? 'area.finding' : 'area.here') }}</button>
        @if (notServed()) {
          <p class="note" role="alert">{{ i.t('area.not_served') }}</p>
        }
        <div class="stack">
          <h3 class="muted">{{ i.t('area.choose') }}</h3>
          @for (a of areas(); track a.zoneId) {
            <div class="row card">
              <button type="button" class="pick grow" (click)="pick(a)">{{ a.name }}</button>
              <hs-speak [text]="a.name" />
              <hs-icon name="next" [size]="20" />
            </div>
          } @empty {
            @if (failed()) { <button type="button" class="btn light block" (click)="load()">{{ i.t('common.retry') }}</button> }
          }
        </div>
      </div>
    </ion-content>
  `,
  styles: `
    .wrap { padding-top: 44px; max-width: 520px; }
    .pin { justify-self: center; color: var(--brinjal); }
    .card { padding: 0 14px 0 0; }
    .pick { min-height: 60px; background: none; border: 0; text-align: left; padding: 8px 16px; font-weight: 600; font-size: 1.1em; }
  `,
})
export class AreaPage {
  protected readonly i = inject(I18n);
  protected readonly areas = signal<ServedArea[]>([]);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);
  protected readonly notServed = signal(false);
  private readonly api = inject(Api);
  private readonly prefs = inject(Prefs);
  private readonly shop = inject(Shop);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);
  private readonly nav = inject(NavController);

  ionViewWillEnter(): void {
    this.voice.prompt(this.i.t('area.title'));
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.areas.set(await this.api.areas(this.prefs.lang()));
    } catch (e) {
      this.failed.set(true);
      this.ui.error(e);
    }
  }

  protected async here(): Promise<void> {
    this.busy.set(true);
    this.notServed.set(false);
    try {
      const p = await locate();
      if (!p) return this.ui.show(this.i.t('area.no_gps'), true);
      const s = await this.api.serviceability(p.lat, p.lng);
      const area = s.served ? this.areas().find((a) => a.orgId === s.orgId) : undefined;
      if (area) this.pick({ ...area, ...p });
      else {
        this.notServed.set(true);
        this.voice.prompt(this.i.t('area.not_served'));
      }
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected pick(a: ServedArea): void {
    if (this.prefs.area()?.orgId !== a.orgId) this.shop.address.set(null);
    this.prefs.area.set({ orgId: a.orgId, name: a.name, nameEn: a.nameEn, lat: a.lat, lng: a.lng });
    void this.nav.navigateRoot('/tabs/home');
  }
}
