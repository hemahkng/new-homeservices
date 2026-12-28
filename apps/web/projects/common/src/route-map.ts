import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, ElementRef, inject, input, OnDestroy, signal, viewChild } from '@angular/core';
import * as L from 'leaflet';
import { firstValueFrom } from 'rxjs';
import { baseMap, mark } from './base-map';
import { I18n } from './i18n';
import { Icon } from './icon';
import { API } from './session';

export interface Point { lat: number; lng: number }
interface Route { points: [number, number][]; meters: number; seconds: number }
/** Nearer than this the two are at the same house: a route would only confuse. */
export const SAME_PLACE_M = 120;
export const metresBetween = (a: Point, b: Point) => L.latLng(a.lat, a.lng).distanceTo([b.lat, b.lng]);

/** House and worker on one map, with the road between them, how far and how long. Both stay in view until the map is moved by hand. */
@Component({
  selector: 'hs-route-map',
  imports: [Icon],
  template: `
    <div class="box">
      <div #map class="map"></div>
      @if (moved()) { <button type="button" class="back" [attr.aria-label]="i.t('map.all')" (click)="fit(true)"><hs-icon name="locate" [size]="24" /></button> }
    </div>
    @if (worker()) {
      <div class="foot" aria-live="polite"><hs-icon [name]="same() ? 'home' : 'truck'" [size]="24" />
        @if (same()) { <b>{{ i.t('map.same') }}</b> } @else { <b class="num">{{ far() }}</b>@if (minutes(); as n) { <span class="muted">{{ i.t('map.minutes', { n }) }}</span> } }
      </div>
    }
  `,
  styles: `
    :host { display: block; border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; background: var(--card); box-shadow: 0 1px 3px rgb(16 22 58 / 0.08); }
    .box { position: relative; } .map { height: clamp(260px, 42vh, 380px); background: var(--line); isolation: isolate; }
    .back { position: absolute; right: 12px; bottom: 28px; width: 46px; height: 46px; display: grid; place-items: center; border-radius: 50%; border: 1px solid var(--line); background: #fff; color: var(--brinjal); box-shadow: 0 2px 8px rgb(16 22 58 / 0.25); }
    .foot { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-top: 1px solid var(--line); } .foot b { font-size: 1.1em; } .foot hs-icon { color: var(--go); }
  `,
})
export class RouteMap implements OnDestroy {
  readonly home = input.required<Point>();
  readonly worker = input<Point | null>(null);
  protected readonly i = inject(I18n);
  private readonly http = inject(HttpClient);
  private readonly el = viewChild.required<ElementRef<HTMLElement>>('map');
  protected readonly moved = signal(false);
  private readonly road = signal<Route | null>(null);
  private readonly straight = computed(() => { const w = this.worker(); return w ? metresBetween(w, this.home()) : 0; });
  protected readonly same = computed(() => this.straight() < SAME_PLACE_M);
  protected readonly far = computed(() => {
    const m = this.road()?.meters ?? this.straight();
    return m < 950 ? `${Math.max(50, Math.round(m / 50) * 50)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`;
  });
  protected readonly minutes = computed(() => { const s = this.road()?.seconds; return s === undefined ? 0 : Math.max(1, Math.round(s / 60)); });
  private map?: L.Map;
  private house?: L.Marker;
  private bike?: L.Marker;
  private line?: L.LayerGroup;
  private size?: ResizeObserver;
  private asked?: { from: Point; at: number };
  private gone = false;

  constructor() {
    effect(() => {
      const h = this.home();
      const w = this.worker();
      if (!this.map) {
        this.map = L.map(this.el().nativeElement, { zoomControl: false, scrollWheelZoom: false }).setView([h.lat, h.lng], 16);
        const zoom = L.control.zoom({ position: 'topright' }).addTo(this.map);
        zoom.getContainer()!.addEventListener('click', () => this.moved.set(true));
        this.map.on('dblclick', () => this.moved.set(true));
        this.el().nativeElement.addEventListener('touchstart', (e) => e.touches.length > 1 && this.moved.set(true), { passive: true });
        baseMap(this.map);
        this.line = L.layerGroup().addTo(this.map);
        this.house = L.marker([h.lat, h.lng], { icon: mark('home'), keyboard: false }).addTo(this.map);
        this.map.on('dragstart', () => this.moved.set(true));
        this.size = new ResizeObserver(() => { this.map?.invalidateSize(); this.fit(); });
        this.size.observe(this.el().nativeElement);
      }
      this.house!.setLatLng([h.lat, h.lng]);
      if (w) {
        if (!this.bike) this.bike = L.marker([w.lat, w.lng], { icon: mark('bike'), keyboard: false, zIndexOffset: 500 }).addTo(this.map);
        else if (!this.bike.getLatLng().equals([w.lat, w.lng])) {
          // Glides to the new place; not while zooming, or it would swim across the map
          const el = this.bike.getElement();
          el?.classList.add('glide');
          setTimeout(() => el?.classList.remove('glide'), 1300);
          this.bike.setLatLng([w.lat, w.lng]);
        }
        void this.follow(w, h);
      }
      this.draw();
      this.fit();
    });
  }

  /** The road is asked for again only after the worker has really moved on. */
  private async follow(from: Point, to: Point): Promise<void> {
    if (metresBetween(from, to) < SAME_PLACE_M) return;
    const last = this.asked;
    if (last && (metresBetween(last.from, from) < 80 || Date.now() - last.at < 20000)) return;
    this.asked = { from, at: Date.now() };
    const r = await firstValueFrom(this.http.post<{ route: Route | null }>(`${API}/maps/route`, { fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng })).catch(() => null);
    if (!this.gone && r) this.road.set(r.route);
  }

  private draw(): void {
    const line = this.line!;
    line.clearLayers();
    const h = this.home();
    const w = this.worker();
    if (!w || this.same()) return;
    const road = this.road();
    const ends = (a: L.LatLngExpression, b: L.LatLngExpression) => L.polyline([a, b], { color: '#5b6785', weight: 4, dashArray: '1 9' }).addTo(line);
    if (!road?.points.length) return void ends([w.lat, w.lng], [h.lat, h.lng]);
    // The part of the road already behind the worker is left out
    let near = 0;
    let best = Infinity;
    road.points.forEach(([lat, lng], n) => { const d = metresBetween(w, { lat, lng }); if (d < best) { best = d; near = n; } });
    const ahead = road.points.slice(near);
    L.polyline(ahead, { color: '#fff', weight: 9 }).addTo(line);
    L.polyline(ahead, { color: '#1a63e0', weight: 5 }).addTo(line);
    ends([w.lat, w.lng], ahead[0]);
    ends(ahead[ahead.length - 1], [h.lat, h.lng]);
  }

  protected fit(byHand = false): void {
    if (byHand) this.moved.set(false);
    if (!this.map || (this.moved() && !byHand)) return;
    const h = this.home();
    const w = this.worker();
    if (!w) return void this.map.setView([h.lat, h.lng], 16);
    this.map.fitBounds(L.latLngBounds([[h.lat, h.lng], [w.lat, w.lng], ...(this.same() ? [] : (this.road()?.points ?? []))]), { paddingTopLeft: [36, 60], paddingBottomRight: [36, 36], maxZoom: 18, animate: false });
  }

  ngOnDestroy(): void {
    this.gone = true;
    this.size?.disconnect();
    this.map?.remove();
  }
}
