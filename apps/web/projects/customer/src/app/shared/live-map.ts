import { Component, effect, ElementRef, input, OnDestroy, viewChild } from '@angular/core';
import * as L from 'leaflet';

type Point = { lat: number; lng: number };
const marker = (cls: string, glyph: string) => L.divIcon({ className: `hs-mark ${cls}`, html: glyph, iconSize: [40, 40], iconAnchor: [20, 20] });

/** The vendor coming to the house. Both points always stay in view. */
@Component({
  selector: 'hs-live-map',
  template: `<div #map class="map"></div>`,
  styles: `:host { display: block; } .map { height: 230px; border-radius: var(--radius); border: 1px solid var(--line); background: var(--line); isolation: isolate; }`,
})
export class LiveMap implements OnDestroy {
  readonly home = input.required<Point>();
  readonly vendor = input.required<Point>();
  private readonly el = viewChild.required<ElementRef<HTMLElement>>('map');
  private map?: L.Map;
  private bike?: L.Marker;

  constructor() {
    effect(() => {
      const h = this.home();
      const v = this.vendor();
      if (!this.map) {
        this.map = L.map(this.el().nativeElement, { zoomControl: false });
        L.tileLayer(document.querySelector<HTMLMetaElement>('meta[name=map-tiles]')!.content, { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(this.map);
        L.marker([h.lat, h.lng], { icon: marker('home', '<svg viewBox="0 -960 960 960" width="22" height="22" fill="currentColor"><path d="M220-180h150v-250h220v250h150v-390L480-765 220-570v390Zm-60 60v-480l320-240 320 240v480H530v-250H430v250H160Zm320-353Z"/></svg>') }).addTo(this.map);
        this.bike = L.marker([v.lat, v.lng], { icon: marker('bike', '<svg viewBox="0 -960 960 960" width="22" height="22" fill="currentColor"><path d="M157-200q-65 0-111-45.5T0-357q0-66 45.5-111.5T156-514l-47-36H0v-50h181l99 60 159-60h140l-78-100h-89v-60h119l86 111 129-64v104h-98l85 110q17-7 34-10.5t35-3.5q66 0 112 45.5T960-356q0 66-46 111t-112 45q-65 0-110.5-45.5T646-356q0-30 10-57t30-49l-35-45-146 223H395l-81-73q0 66-45.5 111.5T157-200Zm0-60q41 0 69-28.5t28-68.5q0-40-28-68.5T157-454q-40 0-68.5 28T60-357q0 41 28.5 69t68.5 28Zm294-280-173 65 173-65h150-150Zm351 280q41 0 69.5-28t28.5-68q0-41-28.5-69.5T802-454q-40 0-68 28.5T706-356q0 40 28 68t68 28Zm-329-84 128-196H451l-173 65 139 131h56Z"/></svg>') }).addTo(this.map);
      }
      this.bike!.setLatLng([v.lat, v.lng]);
      this.map.fitBounds(L.latLngBounds([[h.lat, h.lng], [v.lat, v.lng]]), { padding: [44, 44], maxZoom: 16 });
    });
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }
}
