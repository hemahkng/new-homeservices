import { afterNextRender, Component, computed, ElementRef, inject, Injector, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, NavController } from '@ionic/angular';
import * as L from 'leaflet';
import { Api } from '../core/api';
import { Address, NewAddress } from '../core/models';
import { Shop } from '../core/shop';
import { Bar, baseMap, I18n, Icon, locateNear, Prefs, Ui, Voice } from '@hs/web';

/** Choose a saved address or add one. The pin matters: the vendor can only mark "arrived" within 200 m of it. */
@Component({
  imports: [IonContent, FormsModule, Bar, Icon],
  template: `
    <hs-bar [title]="i.t('address.title')" back="/cart" />
    <ion-content>
      <div class="wrap">
        @if (!adding()) {
          <div class="stack">
            @for (a of list(); track a.id) {
              <div class="line"><button type="button" class="card addr row" (click)="use(a)">
                <hs-icon name="pin" [size]="24" /><span class="grow"><b>{{ a.line1 }}</b><br /><span class="muted">{{ a.area }}, {{ a.city }} – {{ a.pincode }}</span></span><hs-icon name="next" [size]="20" />
              </button><button type="button" class="btn light fix" (click)="edit(a)">{{ i.t('address.change') }}</button></div>
            }
          </div>
          @if (loaded()) { <button type="button" class="btn light block" (click)="startAdding()"><hs-icon name="plus" [size]="22" />{{ i.t('address.add') }}</button> }
        } @else {
          <h2>{{ i.t('address.pin') }}</h2>
          <div class="map"><div #map class="canvas"></div><span class="mark hs-drop"><span><hs-icon name="home" [size]="20" /></span></span></div>
          @if (street(); as s) { <p class="at"><hs-icon name="pin" [size]="22" /><span>{{ i.t('address.pin_at') }}<br /><b>{{ s }}</b></span></p> }
          @if (hint(); as h) { <p class="note" role="status">{{ h }}</p> }
          <div class="two">
            <button type="button" class="btn light" [disabled]="busy()" (click)="here()"><hs-icon name="locate" [size]="24" />{{ i.t('area.here') }}</button>
            <button type="button" class="btn light" [disabled]="busy() || !valid()" (click)="find()"><hs-icon name="pin" [size]="24" />{{ i.t('address.find') }}</button>
          </div>
          <form class="stack" (ngSubmit)="save()">
            <label class="field"><span>{{ i.t('address.line1') }}</span><input name="line1" autocomplete="address-line1" maxlength="200" [(ngModel)]="line1" /></label>
            <label class="field"><span>{{ i.t('address.area') }}</span><input name="area" autocomplete="address-level3" maxlength="80" [(ngModel)]="area" /></label>
            <div class="two">
              <label class="field"><span>{{ i.t('address.city') }}</span><input name="city" autocomplete="address-level2" maxlength="80" [(ngModel)]="city" /></label>
              <label class="field"><span>{{ i.t('address.pincode') }}</span><input name="pincode" inputmode="numeric" autocomplete="postal-code" maxlength="6" [(ngModel)]="pincode" /></label>
            </div>
            <label class="field"><span>{{ i.t('address.landmark') }}</span><input name="landmark" maxlength="120" [(ngModel)]="landmark" /></label>
            <button class="btn block" [disabled]="busy() || !valid()">{{ i.t('address.save') }}</button>
            @if (list().length) { <button type="button" class="btn quiet block" (click)="adding.set(false)">{{ i.t('address.saved') }}</button> }
          </form>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .addr { width: 100%; text-align: left; } .addr hs-icon { color: var(--brinjal); }
    .line { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: stretch; } .fix { height: auto; }
    .at { display: flex; gap: 10px; margin: 0; } .at hs-icon { color: var(--brinjal); }
    .map { position: relative; height: clamp(260px, 40vh, 360px); border-radius: var(--radius); overflow: hidden; border: 1px solid var(--line); isolation: isolate; }
    .canvas { height: 100%; background: var(--line); }
    .mark { position: absolute; left: 50%; top: 50%; width: 38px; height: 46px; transform: translate(-50%, -100%); z-index: 500; pointer-events: none; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  `,
})
export class AddressPage {
  protected readonly i = inject(I18n);
  protected readonly list = signal<Address[]>([]);
  protected readonly loaded = signal(false);
  protected readonly adding = signal(false);
  protected readonly busy = signal(false);
  protected readonly line1 = signal('');
  protected readonly area = signal('');
  protected readonly city = signal('');
  protected readonly pincode = signal('');
  protected readonly landmark = signal('');
  protected readonly valid = computed(() => !!this.line1().trim() && !!this.area().trim() && !!this.city().trim() && /^[1-9]\d{5}$/.test(this.pincode()));
  /** Street under the pin, so that a wrong pin is noticed. */
  protected readonly street = signal('');
  protected readonly hint = signal('');
  private readonly editing = signal<Address | null>(null);
  /** The pin was put somewhere on purpose: by hand, by the phone's position or by the address. */
  private placed = false;
  private naming?: ReturnType<typeof setTimeout>;
  private readonly mapEl = viewChild<ElementRef<HTMLElement>>('map');
  private map?: L.Map;
  private readonly injector = inject(Injector);
  private readonly api = inject(Api);
  private readonly prefs = inject(Prefs);
  private readonly shop = inject(Shop);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);
  private readonly nav = inject(NavController);

  async ionViewWillEnter(): Promise<void> {
    if (!this.shop.count()) return void this.nav.navigateRoot('/cart');
    this.voice.prompt(this.i.t('address.title'));
    try {
      this.list.set(await this.api.addresses());
      this.loaded.set(true);
      if (!this.list().length) this.startAdding();
    } catch (e) {
      this.loaded.set(true);
      this.ui.error(e);
    }
  }

  protected startAdding(): void {
    this.editing.set(null);
    for (const f of [this.line1, this.area, this.pincode, this.landmark]) f.set('');
    if (!this.city()) this.city.set(this.prefs.area()!.nameEn);
    this.open();
  }

  /** A saved address: put the pin right, or the text. */
  protected edit(a: Address): void {
    this.editing.set(a);
    this.line1.set(a.line1);
    this.area.set(a.area);
    this.city.set(a.city);
    this.pincode.set(a.pincode);
    this.landmark.set(a.landmark ?? '');
    this.open();
  }

  private open(): void {
    this.street.set('');
    this.hint.set('');
    this.adding.set(true);
    afterNextRender(() => this.drawMap(), { injector: this.injector });
  }

  private drawMap(): void {
    const el = this.mapEl()?.nativeElement;
    if (!el) return;
    this.map?.remove();
    const old = this.editing();
    const a = old ?? this.prefs.area()!;
    this.placed = !!old;
    this.map = L.map(el, { zoomControl: true }).setView([a.lat, a.lng], old ? 18 : 15);
    baseMap(this.map);
    this.map.on('dragstart', () => { this.placed = true; this.hint.set(''); });
    this.map.on('moveend', () => this.nameIt());
    if (old) this.nameIt();
  }

  protected async here(): Promise<void> {
    this.busy.set(true);
    const p = await locateNear();
    this.busy.set(false);
    if (!p) return this.ui.show(this.i.t('area.no_gps'), true);
    this.placed = true;
    this.map?.setView([p.lat, p.lng], 18, { animate: false });
    // A computer has no GPS: it guesses from the wifi, often some streets away
    this.hint.set(p.accuracy > 50 ? this.i.t('address.rough', { m: p.accuracy }) : '');
  }

  /** Puts the pin where the typed address is. */
  protected async find(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    const p = await this.api.findPlace({ line1: this.line1().trim(), area: this.area().trim(), city: this.city().trim(), pincode: this.pincode() }).catch(() => null);
    this.busy.set(false);
    if (p) this.map?.setView([p.lat, p.lng], p.exact ? 18 : 16, { animate: false });
    this.hint.set(this.i.t(p ? (p.exact ? 'address.found' : 'address.found_area') : 'address.not_found'));
    this.mapEl()?.nativeElement.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  /** The street under the pin, once the map stands still. */
  private nameIt(): void {
    clearTimeout(this.naming);
    this.street.set('');
    if (!this.placed && !this.hint()) return;
    this.naming = setTimeout(async () => {
      const c = this.map!.getCenter();
      const r = await this.api.placeName(c.lat, c.lng).catch(() => null);
      if (r && this.map?.getCenter().equals(c)) this.street.set([r.road, r.pincode].filter(Boolean).join(' – '));
    }, 900);
  }

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    if (!this.placed) {
      // Never save the middle of the town as the house: the worker would be sent there
      await this.find();
      this.placed = true;
      return;
    }
    this.busy.set(true);
    try {
      const old = this.editing();
      const c = this.map!.getCenter();
      const a = await (old ? (x: NewAddress) => this.api.changeAddress(old.id, x) : this.api.addAddress)({
        line1: this.line1().trim(),
        area: this.area().trim(),
        city: this.city().trim(),
        pincode: this.pincode(),
        landmark: this.landmark().trim() || undefined,
        lat: c.lat,
        lng: c.lng,
      });
      this.list.update((l) => (old ? l.map((x) => (x.id === a.id ? a : x)) : [...l, a]));
      this.adding.set(false);
      if (a.serviceability.served) this.use(a);
      else this.ui.show(this.i.t('errors.not_served'), true);
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected use(a: Address): void {
    if (this.shop.address()?.id !== a.id) this.shop.slot.set(null);
    this.shop.address.set(a);
    void this.nav.navigateForward('/book/slot');
  }
}
