import { afterNextRender, Component, DestroyRef, ElementRef, inject, input, output, signal, viewChild, viewChildren } from '@angular/core';
import type { Scene3D, Spot } from './house-scene';

export interface HouseSpot { spot: Spot; id: string; name: string }
/** Where the spots are in the still picture, in percent. */
const STILL: Record<Spot, [number, number]> = { electrician: [42.9, 37.4], plumbing: [40.6, 56.3], painting: [65.4, 40.5], carpentry: [69.9, 58.3], ac: [51.4, 38.5], cleaning: [57, 66], appliance: [47, 57] };
const FRAME = 1000 / 30;

/**
 * The house in 3D. A still picture is there at once; the moving one takes its place when the phone can do it.
 * It rests while it is out of sight, and stays still for people who asked for less motion or to save data.
 */
@Component({
  selector: 'hs-house',
  template: `
    <div class="stage" #stage [class.live]="live()" (pointermove)="turn($event)" (pointerleave)="scene?.look(0, 0)">
      <img src="art/house.webp" alt="" decoding="async" />
      <canvas #canvas aria-hidden="true"></canvas>
      @for (s of spots(); track s.id) {
        <button type="button" #pin [class.up]="s.spot === 'painting' || s.spot === 'carpentry'" [class.left]="s.spot === 'electrician' || s.spot === 'plumbing' || s.spot === 'appliance'" [style.left.%]="still[s.spot][0]" [style.top.%]="still[s.spot][1]" (click)="chosen.emit(s)"><i></i><span>{{ s.name }}</span></button>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .stage { position: relative; width: 100%; aspect-ratio: 9 / 8; touch-action: pan-y; }
    img, canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
    img { object-fit: contain; transition: opacity 0.6s; } canvas { opacity: 0; transition: opacity 0.6s; }
    .live img { opacity: 0; } .live canvas { opacity: 1; }
    button { position: absolute; width: 0; height: 0; padding: 0; border: 0; background: none; color: #fff; }
    i { position: absolute; left: -7px; top: -7px; width: 14px; height: 14px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 4px rgb(255 255 255 / 0.35); }
    i::after { content: ''; position: absolute; inset: 0; border-radius: 50%; border: 2px solid #fff; animation: ping 2.2s ease-out infinite; }
    span { position: absolute; top: -21px; left: 18px; white-space: nowrap; padding: 9px 14px; border-radius: 21px; font-size: 14px; font-weight: 600; line-height: 24px; background: rgb(11 18 51 / 0.72); border: 1px solid rgb(255 255 255 / 0.32); backdrop-filter: blur(10px); transition: background 0.15s; }
    .left span { left: auto; right: 18px; }
    button:hover span, button:focus-visible span { background: #fff; color: #0b1233; }
    @keyframes ping { to { transform: scale(3.2); opacity: 0; } }
    @media (max-width: 480px) { span { font-size: 13px; padding: 5px 11px; top: -18px; } .up span { left: -24px; top: -50px; } }
  `,
})
export class House {
  readonly spots = input<HouseSpot[]>([]);
  readonly chosen = output<HouseSpot>();
  protected readonly live = signal(false);
  protected readonly still = STILL;
  protected scene?: Scene3D;
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly pins = viewChildren<ElementRef<HTMLElement>>('pin');
  private seen = false;
  private gone = false;
  private loading = false;
  private raf = 0;
  private last = 0;
  private time = 5;

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
      if (matchMedia('(prefers-reduced-motion: reduce)').matches || nav.connection?.saveData || (nav.deviceMemory ?? 4) < 3) return;
      const el = this.stage().nativeElement;
      const sight = new IntersectionObserver(([e]) => {
        this.seen = e.isIntersecting;
        if (this.seen) void this.start();
      });
      const size = new ResizeObserver(() => el.clientWidth && this.scene?.size(el.clientWidth, el.clientHeight));
      sight.observe(el);
      size.observe(el);
      destroy.onDestroy(() => {
        this.gone = true;
        cancelAnimationFrame(this.raf);
        sight.disconnect();
        size.disconnect();
        this.scene?.dispose();
      });
    });
  }

  protected turn(e: PointerEvent): void {
    const b = this.stage().nativeElement.getBoundingClientRect();
    this.scene?.look(((e.clientX - b.left) / b.width) * 2 - 1, ((e.clientY - b.top) / b.height) * 2 - 1);
  }

  private async start(): Promise<void> {
    if (!this.scene && !this.loading) {
      this.loading = true;
      try {
        const { houseScene } = await import('./house-scene');
        if (this.gone) return;
        const el = this.stage().nativeElement;
        const small = el.clientWidth < 480;
        this.scene = houseScene(this.canvas().nativeElement, { ratio: Math.min(devicePixelRatio, small ? 2 : 1.5), shadows: true });
        this.scene.size(el.clientWidth, el.clientHeight);
      } catch {
        return; // no 3D on this phone: the still picture stays, and nothing is tried again
      }
    }
    cancelAnimationFrame(this.raf);
    if (this.scene) this.raf = requestAnimationFrame((t) => this.tick(t));
  }

  private tick(now: number): void {
    if (this.gone || !this.seen) return;
    this.raf = requestAnimationFrame((t) => this.tick(t));
    if (document.hidden || now - this.last < FRAME - 2) return;
    this.time += Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    this.scene!.frame(this.time);
    if (!this.live()) this.live.set(true);
    const el = this.stage().nativeElement;
    this.pins().forEach((p, n) => {
      const s = this.spots()[n];
      if (!s) return;
      const at = this.scene!.at(s.spot);
      p.nativeElement.style.left = `${(at.x / el.clientWidth) * 100}%`;
      p.nativeElement.style.top = `${(at.y / el.clientHeight) * 100}%`;
    });
  }
}
