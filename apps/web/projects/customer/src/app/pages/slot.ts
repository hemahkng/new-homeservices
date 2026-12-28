import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { IonContent, NavController } from '@ionic/angular';
import { Api } from '../core/api';
import { Slot } from '../core/models';
import { Shop } from '../core/shop';
import { Bar, I18n, Icon, Speak, Ui, Voice } from '@hs/web';

const DAY = 86400000;
/** YYYY-MM-DD in Indian time. */
const ymd = (t: number) => new Date(t + 330 * 60000).toISOString().slice(0, 10);

/** Day and time. A time can be chosen only if a vendor is free for the whole job. */
@Component({
  imports: [IonContent, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="i.t('slot.title')" [back]="moving ? '/order/' + moving : '/book/address'" />
    <ion-content>
      <div class="wrap">
        <div class="days" role="group" [attr.aria-label]="i.t('slot.day')">
          @for (d of days; track d) {
            <button type="button" [class.on]="day() === d" [attr.aria-pressed]="day() === d" (click)="pickDay(d)">
              <span>{{ dayName(d) }}</span><b>{{ i.date(noon(d), { day: 'numeric' }) }}</b><span class="small">{{ i.date(noon(d), { month: 'short' }) }}</span>
            </button>
          }
        </div>
        @if (slots(); as list) {
          <div class="stack">
            @for (s of list; track s.start) {
              @if (s.available) {
                <div class="card row time"><button type="button" class="grow" (click)="pick(s)"><hs-icon name="clock" [size]="24" /><span>{{ i.slot(s.start, s.end) }}@if (s.days) { <br /><span class="muted reg">{{ i.t('slot.days', { n: s.days }) }}</span> }</span></button><hs-speak [text]="i.slot(s.start, s.end)" /></div>
              }
            } @empty {}
            @if (!anyFree()) {
              <div class="note stack"><p>{{ i.t('slot.none') }}</p><button type="button" class="btn light" (click)="ui.talkOpen.set(true)"><hs-icon name="headset" [size]="24" />{{ i.t('talk.call_me') }}</button></div>
            }
          </div>
        } @else {
          <div class="stack" aria-hidden="true"><div class="card wait"></div><div class="card wait"></div><div class="card wait"></div></div>
        }
      </div>
    </ion-content>
  `,
  styles: `
    .days { display: flex; gap: 8px; overflow-x: auto; margin: 0 -16px; padding: 2px 16px; }
    .days button { flex: 1 0 82px; display: grid; justify-items: center; padding: 10px 6px; border-radius: var(--radius); border: 1px solid var(--line); background: var(--card); }
    .days b { font-size: 1.5em; line-height: 1.2; }
    .days .on { background: var(--brinjal); border-color: var(--brinjal); color: #fff; }
    .time { padding: 0 12px 0 0; } .time > button { display: flex; align-items: center; gap: 14px; min-height: 66px; padding: 8px 16px; border: 0; background: none; font-weight: 600; font-size: 1.1em; }
    .time span { text-align: left; } .reg { font-weight: 500; font-size: 0.9em; } .time hs-icon { color: var(--brinjal); } .wait { height: 66px; background: var(--brinjal-soft); border: 0; }
  `,
})
export class SlotPage {
  protected readonly i = inject(I18n);
  protected readonly ui = inject(Ui);
  protected readonly days = Array.from({ length: 7 }, (_, n) => ymd(Date.now() + n * DAY));
  protected readonly day = signal(this.days[0]);
  protected readonly slots = signal<Slot[] | null>(null);
  private busy = false;
  protected readonly anyFree = signal(true);
  private readonly api = inject(Api);
  private readonly shop = inject(Shop);
  private readonly voice = inject(Voice);
  private readonly nav = inject(NavController);

  /** Set when an existing booking gets another time. */
  protected readonly moving = inject(ActivatedRoute).snapshot.params['id'] as string | undefined;

  async ionViewWillEnter(): Promise<void> {
    if (!this.moving && (!this.shop.address() || !this.shop.count())) return void this.nav.navigateRoot('/cart');
    this.voice.prompt(this.i.t('slot.title'));
    await this.load();
    if (!this.anyFree() && this.day() === this.days[0]) await this.pickDay(this.days[1]); // evening: start with tomorrow
  }

  protected noon(d: string): string {
    return `${d}T06:30:00Z`;
  }

  protected dayName(d: string): string {
    if (d === this.days[0]) return this.i.t('slot.today');
    if (d === this.days[1]) return this.i.t('slot.tomorrow');
    return this.i.date(this.noon(d), { weekday: 'short' });
  }

  protected async pickDay(d: string): Promise<void> {
    this.day.set(d);
    await this.load();
  }

  private async load(): Promise<void> {
    const day = this.day();
    this.slots.set(null);
    this.anyFree.set(true);
    try {
      const list = await (this.moving ? this.api.orderSlots(this.moving, day) : this.api.slots(this.shop.address()!.id, this.shop.items(), day));
      if (day !== this.day()) return;
      this.anyFree.set(list.some((s) => s.available));
      this.slots.set(list);
    } catch (e) {
      this.slots.set([]);
      this.anyFree.set(false);
      this.ui.error(e);
    }
  }

  protected async pick(s: Slot): Promise<void> {
    if (this.moving) {
      if (this.busy) return;
      this.busy = true;
      try {
        await this.api.reschedule(this.moving, s.start);
        this.ui.show(this.i.t('move.done'));
        void this.nav.navigateBack('/order/' + this.moving);
      } catch (e) {
        this.ui.error(e);
        await this.load();
      } finally {
        this.busy = false;
      }
      return;
    }
    this.shop.slot.set(s);
    void this.nav.navigateForward('/book/confirm');
  }
}
