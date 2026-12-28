import { Component, computed, effect, ElementRef, inject, input, OnDestroy, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import type { OrderStatus } from '@hs/shared';
import { baseMap, I18n, look, mark } from '@hs/web';
import { Office } from '../core/office';

@Component({
  selector: 'of-status',
  template: `<span class="pill" [class]="'pill ' + tone()">{{ i.t('status.' + status()) }}</span>`,
})
export class StatusPill {
  readonly status = input.required<string>();
  protected readonly i = inject(I18n);
  protected readonly tone = computed(() => (this.status() === 'ESCALATED' ? 'bad' : look(this.status() as OrderStatus).tone));
}

/** On or off, saved at once by the page that shows it. */
@Component({
  selector: 'of-switch',
  template: `<button type="button" role="switch" [attr.aria-checked]="on()" [attr.aria-label]="label()" [title]="label()" [disabled]="disabled()" [class.on]="on()" (click)="$event.stopPropagation(); flip.emit(!on())"></button>`,
  styles: `
    :host { display: inline-flex; flex: none; } button { width: 46px; height: 27px; border: 0; border-radius: 14px; background: #b6bfcc; position: relative; transition: background 0.15s; } button::after { content: ''; position: absolute; left: 3px; top: 3px; width: 21px; height: 21px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgb(0 0 0 / 0.3); transition: transform 0.15s; } .on { background: var(--go); } .on::after { transform: translateX(19px); } button:disabled { opacity: 0.6; }
  `,
})
export class Switch {
  readonly on = input.required<boolean>();
  readonly label = input('');
  readonly disabled = input(false);
  readonly flip = output<boolean>();
}

/** Native dialog: keyboard, focus and Escape come from the browser. */
@Component({
  selector: 'of-dialog',
  template: `
    <dialog #d (close)="closed.emit()" [attr.aria-label]="title()">
      @if (open()) { <h2>{{ title() }}</h2><ng-content /> }
    </dialog>
  `,
  styles: `
    dialog { border: 0; border-radius: var(--radius); padding: 22px; width: min(var(--w, 520px), 94vw); max-height: 92vh; overflow: auto; color: var(--ink); background: var(--card); box-shadow: 0 20px 60px rgb(20 24 45 / 0.4); }
    dialog[open] { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); } dialog::backdrop { background: rgb(28 32 51 / 0.55); }
  `,
})
export class Dialog {
  readonly open = input.required<boolean>();
  readonly title = input('');
  readonly closed = output<void>();
  private readonly el = viewChild.required<ElementRef<HTMLDialogElement>>('d');
  constructor() {
    effect(() => {
      const d = this.el().nativeElement;
      if (this.open() && !d.open) d.showModal();
      else if (!this.open() && d.open) d.close();
    });
  }
}

/** A private picture (KYC paper, job photo): fetched with the login, never by a plain link. */
@Component({
  selector: 'of-photo',
  template: `
    @if (url(); as u) {
      @if (pdf()) { <a [href]="u" target="_blank" class="btn light">PDF</a> } @else { <a [href]="u" target="_blank"><img [src]="u" [alt]="alt()" /></a> }
    } @else { <div class="wait">{{ failed() ? '—' : '…' }}</div> }
  `,
  styles: `img, .wait { display: block; width: 100%; height: 190px; object-fit: cover; border-radius: 8px; background: var(--brinjal-soft); } .wait { display: grid; place-items: center; color: var(--muted); }`,
})
export class Photo implements OnDestroy {
  readonly path = input.required<string>();
  readonly alt = input('');
  protected readonly url = signal<string | null>(null);
  protected readonly pdf = signal(false);
  protected readonly failed = signal(false);
  private readonly office = inject(Office);
  constructor() {
    effect(() => {
      const path = this.path();
      void this.office.file(path).then(
        (b) => {
          this.pdf.set(b.type === 'application/pdf');
          this.url.set(URL.createObjectURL(b));
        },
        () => this.failed.set(true),
      );
    });
  }
  ngOnDestroy(): void {
    if (this.url()) URL.revokeObjectURL(this.url()!);
  }
}

/** Shows a personal number only after a reason, which goes into the activity log. */
@Component({
  selector: 'of-number',
  imports: [Dialog, FormsModule],
  template: `
    <b class="num">{{ full() ?? masked() }}</b>
    @if (allowed() && !full()) { <button type="button" class="btn quiet" (click)="asking.set(true); $event.stopPropagation()">{{ i.t('num.show') }}</button> }
    <of-dialog [open]="asking()" [title]="i.t('num.why')" (closed)="asking.set(false)">
      <form class="stack" (ngSubmit)="go()"><p class="muted">{{ i.t('num.logged') }}</p>
        <label class="field"><span>{{ i.t('common.reason') }}</span><input name="reason" maxlength="300" [(ngModel)]="reason" /></label>
        <button class="btn" [disabled]="reason().trim().length < 3">{{ i.t('num.show') }}</button></form>
    </of-dialog>
  `,
  styles: `:host { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }`,
})
export class SecretNumber {
  readonly masked = input.required<string>();
  readonly allowed = input(false);
  /** Asks the server for the full number with this reason. */
  readonly reveal = input.required<(reason: string) => Promise<string>>();
  protected readonly i = inject(I18n);
  protected readonly full = signal<string | null>(null);
  protected readonly asking = signal(false);
  protected readonly reason = signal('');
  protected async go(): Promise<void> {
    const v = await this.reveal()(this.reason().trim()).catch(() => null);
    this.asking.set(false);
    this.full.set(v);
  }
}

/** Map with one pin; click or drag to move it. An optional circle shows a branch's area. */
@Component({
  selector: 'of-map',
  template: `<div #map class="map"></div>`,
  styles: `.map { height: 260px; border-radius: 8px; border: 1px solid var(--line); background: var(--line); isolation: isolate; }`,
})
export class PinMap implements OnDestroy {
  readonly at = input.required<{ lat: number; lng: number }>();
  readonly km = input<number | null>(null);
  readonly moved = output<{ lat: number; lng: number }>();
  private readonly el = viewChild.required<ElementRef<HTMLElement>>('map');
  private map?: L.Map;
  private pin?: L.Marker;
  private ring?: L.Circle;
  private size?: ResizeObserver;
  constructor() {
    effect(() => {
      const p = this.at();
      const km = this.km();
      if (!this.map) {
        this.map = L.map(this.el().nativeElement).setView([p.lat, p.lng], km ? 11 : 14);
        baseMap(this.map);
        this.pin = L.marker([p.lat, p.lng], { draggable: true, icon: mark('pin') }).addTo(this.map);
        this.pin.on('dragend', () => this.moved.emit(this.pin!.getLatLng()));
        this.map.on('click', (e) => this.moved.emit(e.latlng));
        // Inside a dialog the size is known only after it opens; centre again then
        this.size = new ResizeObserver(() => {
          const { lat, lng } = this.pin!.getLatLng();
          this.map?.invalidateSize().setView([lat, lng], undefined, { animate: false });
        });
        this.size.observe(this.el().nativeElement);
      }
      this.pin!.setLatLng([p.lat, p.lng]);
      if (!this.map.getBounds().contains([p.lat, p.lng])) this.map.panTo([p.lat, p.lng]);
      if (km) {
        this.ring ??= L.circle([p.lat, p.lng], { radius: km * 1000, color: '#2f4fb5' }).addTo(this.map);
        this.ring.setLatLng([p.lat, p.lng]).setRadius(km * 1000);
      }
    });
  }
  ngOnDestroy(): void {
    this.size?.disconnect();
    this.map?.remove();
  }
}
