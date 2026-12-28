import { Injectable, Logger } from '@nestjs/common';
import { env } from '../../config';

export interface Point { lat: number; lng: number }
export interface Found extends Point { exact: boolean }
export interface Place { road: string; pincode: string }
export interface Route { points: [number, number][]; meters: number; seconds: number }

const KEEP = 2000;
/** The public address server allows one question a second. */
const GAP_MS = 1100;
const WAITING_MAX = 8;
/** Cars on empty roads are faster than a bike in town traffic. */
const TRAFFIC = 1.4;

/**
 * Address to point, point to street name, and the road between two points. Asked from here, not from the phones:
 * answers are kept, the outside servers see no customer, and they can be changed in one place. Without an answer the apps go on.
 */
@Injectable()
export class MapsService {
  private readonly log = new Logger('Maps');
  private readonly kept = new Map<string, unknown>();
  private turn: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  /** The typed address on the map: the street if it is known, else the area. */
  async find(q: { line1: string; area: string; city: string; pincode: string }): Promise<Found | null> {
    // A door number confuses the search: only the street is on the map
    const street = q.line1.replace(/^\s*(no\.?|door|flat|plot|old|new|#|\d+[a-z]?([/-]\d+[a-z]?)*|[,.:\s])+/i, '').trim();
    const tries = [
      ...(street ? [{ text: `${street}, ${q.area}, ${q.city} ${q.pincode}`, exact: true }] : []),
      { text: `${q.area}, ${q.city} ${q.pincode}`, exact: false },
      { text: `${q.area}, ${q.city}`, exact: false },
    ];
    for (const t of tries) {
      const r = await this.address<{ lat: string; lon: string; place_rank?: number }[]>(`search?limit=1&countrycodes=in&q=${encodeURIComponent(t.text)}`);
      if (r === undefined) return null; // no server, or it is down: asking again does not help
      if (r[0]) return { lat: Number(r[0].lat), lng: Number(r[0].lon), exact: t.exact && (r[0].place_rank ?? 0) >= 26 };
    }
    return null;
  }

  /** Street and pincode at a point, so that people can see whether the pin is right. */
  async place(p: Point): Promise<Place | null> {
    const r = await this.address<{ address?: Record<string, string> }>(`reverse?zoom=18&addressdetails=1&lat=${p.lat.toFixed(5)}&lon=${p.lng.toFixed(5)}`);
    const a = r?.address;
    if (!a) return null;
    const near = [a.road ?? a.pedestrian ?? a.hamlet, a.suburb ?? a.village ?? a.town ?? a.city].filter(Boolean);
    return near.length ? { road: near.join(', '), pincode: a.postcode ?? '' } : null;
  }

  async route(from: Point, to: Point): Promise<Route | null> {
    const base = env.providers.routerUrl;
    if (!base) return null;
    const at = (p: Point) => `${p.lng.toFixed(4)},${p.lat.toFixed(4)}`;
    const r = await this.ask<{ routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[] }>(`${base}/route/v1/driving/${at(from)};${at(to)}?overview=full&geometries=geojson`);
    const best = r?.routes?.[0];
    return best ? { points: best.geometry.coordinates.map(([lng, lat]) => [lat, lng]), meters: Math.round(best.distance), seconds: Math.round(best.duration * TRAFFIC) } : null;
  }

  /** One question at a time to the address server; when too many wait, the app goes on without. */
  private async address<T>(path: string): Promise<T | undefined> {
    const base = env.providers.geocoderUrl;
    if (!base) return undefined;
    const url = `${base}/${path}&format=jsonv2&accept-language=en`;
    if (this.kept.has(url)) return this.kept.get(url) as T;
    if (this.waiting >= WAITING_MAX) return undefined;
    this.waiting++;
    const mine = this.turn.then(() => this.ask<T>(url)).finally(() => this.waiting--);
    this.turn = mine.then(() => new Promise((r) => setTimeout(r, GAP_MS)));
    return mine;
  }

  private async ask<T>(url: string): Promise<T | undefined> {
    if (this.kept.has(url)) return this.kept.get(url) as T;
    try {
      const r = await fetch(url, { headers: { 'User-Agent': `HomeServices/1.1 (${env.publicApiUrl || env.brandName})` }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error(String(r.status));
      const v = (await r.json()) as T;
      if (this.kept.size >= KEEP) this.kept.delete(this.kept.keys().next().value!);
      this.kept.set(url, v);
      return v;
    } catch (e) {
      this.log.warn(`${new URL(url).host}: ${(e as Error).message}`); // the address itself stays out of the log
      return undefined;
    }
  }
}
