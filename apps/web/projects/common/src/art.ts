import { Component, computed, input, linkedSignal } from '@angular/core';
import { Icon } from './icon';

/**
 * Real photographs from Unsplash, shown from their own image server as Unsplash asks for.
 * Licence: free for business use, no fee, no permission needed (https://unsplash.com/license).
 * To use your own photo, put its address here in place of the number: '/photos/fan.jpg'.
 */
const PHOTO: Record<string, string> = {
  hero: '1621905252507-b35492cc74b4',
  electrician: '1621905251189-08b45d6a269e',
  plumbing: '1749532125405-70950966b0e5',
  paint: '1562259949-e8e7689d7828',
  tap: '1629078692818-c5a0443f4ae3',
  fan: '1576503963299-fcd31822b523',
  'fan-repair': '1621905251918-48416bd8575a',
  'wall-fan': '1582558006297-f996ed8adfec',
  'exhaust-fan': '1633922273215-a902cbf4f4b9',
  'decorative-fan': '1609519479841-5fd3b2884e17',
  switch: '1623707430101-9e74cefe05e2',
  regulator: '1650508311049-31f2d0b83507',
  wood: '1505798577917-a65157d3320a',
  ac: '1759772238012-9d5ad59ae637',
  clean: '1758273238415-01ec03d9ef27',
  washer: '1626806787461-102c1bfaaea1',
  fridge: '1629042306548-1bfb25a3ff78',
  heater: '1620653713380-7a34b773fef8',
  lock: '1759452003649-552896c8ed63',
  bulb: '1507494924047-60b8ee826ca9',
  tool: '1676311396794-f14881e9daaa',
  home: '1632829882891-5047ccc421bc',
  'wall-paint': '1693985120993-e9b203ce7631',
  wiring: '1758101755915-462eddc23f57',
  inverter: '1635335874521-7987db781153',
  doorbell: '1538766017398-415434a31a5b',
  door: '1532550256335-c281a64ac9f6',
  curtain: '1631510390389-c1e4fb20ff31',
  drain: '1676210134188-4c05dd172f89',
  motor: '1650551182991-b07558247564',
  tank: '1795536973158-ae4aae67c92a',
  toilet: '1569597967185-cd6120712154',
  shower: '1576678433413-202829a1ab98',
  basin: '1714479120969-436c216a3cd4',
  acout: '1718203862467-c33159fdc504',
  cooler: '1658304830982-8a515f340877',
  tv: '1595935736128-db1f0a261263',
  microwave: '1585659722983-3a675dabf23d',
  mixer: '1773579305267-8d75e0af5be4',
  stove: '1608454770647-01dc0f7dd97d',
  chimney: '1778731525496-3e7bd4807e55',
  bath: '1737372805905-be0b91ec86fb',
  kitchen: '1585421514284-efb74c2b69ba',
  sofa: '1686178827149-6d55c72d81df',
  bed: '1722247521037-49979a2971f7',
  pest: '1581578017093-cd30fce4eeb7',
  assembly: '1571018400279-7f33252d0ad6',
  furniture: '1772338537689-056082f100a9',
  tile: '1656646523907-97b094c7e63a',
  cctv: '1549109926-58f039549485',
  wifi: '1606904825846-647eb07f5be2',
  garden: '1617576683096-00fc8eecb3af',
  movers: '1714647211902-bb711d643a17',
};

/** Names that have a photo but share a drawing. */
const SAME: Record<string, string> = { hero: 'tool', home: 'tool', 'wall-paint': 'paint', basin: 'tap', assembly: 'furniture' };

function photo(name: string, width: number): string {
  const p = PHOTO[name] ?? PHOTO['tool'];
  return p.includes('/') ? p : `https://images.unsplash.com/photo-${p}?auto=format&fit=crop&q=75&w=${width}`;
}

/** A photograph of a trade or service. Without a network, or if a photo is gone, its icon stands in. */
@Component({
  selector: 'hs-art',
  imports: [Icon],
  host: { '[class.fill]': 'fill()', '[style.width.px]': 'fill() ? null : size()', '[style.height.px]': 'fill() ? null : size()' },
  template: `
    @if (ok()) { <img [src]="src()" [srcset]="set()" [sizes]="sizes()" alt="" decoding="async" [attr.loading]="now() ? null : 'lazy'" (error)="ok.set(false)" /> }
    @else { <hs-icon [name]="icon()" [size]="fill() ? 48 : size() * 0.5" /> }
  `,
  styles: `
    :host { display: grid; place-items: center; flex: none; overflow: hidden; border-radius: 14px; background: #e9edf3; color: #7c8798; }
    :host(.fill) { width: 100%; height: 100%; border-radius: 0; } img { width: 100%; height: 100%; object-fit: cover; object-position: var(--at, center); display: block; }
  `,
})
export class Art {
  readonly name = input.required<string>();
  readonly size = input(48);
  /** Fills the box it stands in. */
  readonly fill = input(false);
  /** For a photo at the top of a page: load it at once. */
  readonly now = input(false);
  readonly sizes = input('(min-width: 900px) 420px, 60vw');
  protected readonly ok = linkedSignal(() => !!this.name());
  protected readonly src = computed(() => photo(this.name(), this.fill() ? 800 : this.size() * 2));
  protected readonly set = computed(() => (this.fill() ? [480, 800, 1200, 1800].map((w) => `${photo(this.name(), w)} ${w}w`).join(', ') : ''));
  protected readonly icon = computed(() => (SAME[this.name()] ?? (this.name() in PHOTO ? this.name() : 'tool')));
}
