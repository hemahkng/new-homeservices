import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonAlert, IonContent } from '@ionic/angular';
import { Bar, I18n, Icon, Ui } from '@hs/web';
import { Api, Day, Schedule } from '../core/api';

const ymd = (t: number) => new Date(t + 330 * 60000).toISOString().slice(0, 10);
const HOURS = Array.from({ length: 17 }, (_, n) => (n + 6) * 60); // 6 am to 10 pm

/** Working days and hours, and leave. Jobs are offered only inside these hours. */
@Component({
  imports: [IonContent, IonAlert, FormsModule, Bar, Icon],
  template: `
    <hs-bar [title]="i.t('tab.calendar')" />
    <ion-content>
      <div class="wrap">
        @if (s(); as s) {
          <section class="stack"><h2>{{ i.t('cal.hours') }}</h2>
            <div class="card pad0">
              @for (w of week; track w) {
                @let d = day(w);
                <div class="row item">
                  <button type="button" role="switch" class="grow on-off" [attr.aria-checked]="!!d" (click)="toggle(w)"><span class="sw" [class.on]="d"></span><b>{{ name(w) }}</b></button>
                  @if (d) {
                    <select [attr.aria-label]="name(w) + ' ' + i.t('cal.from')" [ngModel]="d.startMin" (ngModelChange)="edit(w, { startMin: +$event })">@for (h of hours; track h) { <option [ngValue]="h">{{ clock(h) }}</option> }</select>
                    <select [attr.aria-label]="name(w) + ' ' + i.t('cal.to')" [ngModel]="d.endMin" (ngModelChange)="edit(w, { endMin: +$event })">@for (h of hours; track h) { <option [ngValue]="h">{{ clock(h) }}</option> }</select>
                  } @else { <span class="muted">{{ i.t('cal.off') }}</span> }
                </div>
              }
            </div>
            @if (dirty()) { <button type="button" class="btn block" [disabled]="busy()" (click)="save()">{{ i.t('cal.save') }}</button> }
          </section>
          <section class="stack"><h2>{{ i.t('cal.leave') }}</h2>
            @for (l of s.leaves; track l.id) { <div class="card row"><b class="grow">{{ i.date(l.from + 'T06:30:00Z', { weekday: 'short', day: 'numeric', month: 'short' }) }}@if (l.to !== l.from) { – {{ i.date(l.to + 'T06:30:00Z', { weekday: 'short', day: 'numeric', month: 'short' }) }} }</b><button type="button" class="btn danger" [disabled]="busy()" (click)="remove(l.id)">{{ i.t('cal.cancel') }}</button></div> }
            <form class="card stack" (ngSubmit)="leave(false)">
              <div class="two"><label class="field"><span>{{ i.t('cal.from') }}</span><input type="date" name="from" [min]="today" [(ngModel)]="from" /></label><label class="field"><span>{{ i.t('cal.to') }}</span><input type="date" name="to" [min]="from()" [(ngModel)]="to" /></label></div>
              <button class="btn light block" [disabled]="busy() || !from() || to() < from()"><hs-icon name="plus" [size]="22" />{{ i.t('cal.take') }}</button>
            </form>
          </section>
        }
      </div>
    </ion-content>
    <ion-alert [isOpen]="clash() > 0" [header]="i.t('cal.clash', { n: clash() })" [message]="i.t('cal.clash_sub')" [buttons]="buttons()" (didDismiss)="clash.set(0)" />
  `,
  styles: `
    @media (min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 1/1) { hs-bar { display: none; } }

    .item { padding: 6px 12px; min-height: 62px; flex-wrap: wrap; row-gap: 4px; } .on-off { flex: 1 1 130px; } .on-off { display: flex; align-items: center; gap: 12px; min-height: 48px; border: 0; background: none; text-align: left; padding: 0; }
    .sw { flex: none; width: 46px; height: 28px; border-radius: var(--radius); background: var(--edge); position: relative; } .sw::after { content: ''; position: absolute; left: 3px; top: 3px; width: 22px; height: 22px; border-radius: 50%; background: #fff; transition: transform 0.15s; } .sw.on { background: var(--go); } .sw.on::after { transform: translateX(18px); }
    select { min-height: 46px; padding: 4px 6px; border: 1px solid var(--edge); border-radius: 10px; background: #fff; color: var(--ink); font: inherit; font-weight: 600; font-size: 0.92em; } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .field { min-width: 0; } .field input { padding: 8px; } @media (max-width: 370px) { .two { grid-template-columns: 1fr; } .on-off { flex-basis: 100%; } select { flex: 1; } }
  `,
})
export class CalendarPage {
  protected readonly i = inject(I18n);
  protected readonly week = [1, 2, 3, 4, 5, 6, 0];
  protected readonly hours = HOURS;
  protected readonly today = ymd(Date.now());
  protected readonly s = signal<Schedule | null>(null);
  protected readonly days = signal<Day[]>([]);
  protected readonly dirty = signal(false);
  protected readonly busy = signal(false);
  protected readonly from = signal(ymd(Date.now() + 86400000));
  protected readonly to = signal(ymd(Date.now() + 86400000));
  protected readonly clash = signal(0);
  protected readonly buttons = computed(() => [
    { text: this.i.t('cal.keep'), role: 'cancel' },
    { text: this.i.t('cal.give_up'), role: 'destructive', handler: () => void this.leave(true) },
  ]);
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);

  ionViewWillEnter(): void {
    void this.run(() => this.api.schedule());
  }

  protected day(w: number): Day | undefined {
    return this.days().find((d) => d.weekday === w);
  }
  protected name(w: number): string {
    return this.i.date(new Date(Date.UTC(2026, 1, 1 + w, 6)), { weekday: 'long' }); // 1 Feb 2026 was a Sunday
  }
  protected clock(min: number): string {
    return this.i.date(new Date(Date.UTC(2026, 1, 1, 0, min - 330)), { hour: 'numeric', hour12: true });
  }
  protected toggle(w: number): void {
    this.dirty.set(true);
    this.days.update((ds) => (ds.some((d) => d.weekday === w) ? ds.filter((d) => d.weekday !== w) : [...ds, { weekday: w, startMin: 540, endMin: 1080 }]));
  }
  protected edit(w: number, patch: Partial<Day>): void {
    this.dirty.set(true);
    this.days.update((ds) => ds.map((d) => (d.weekday === w ? { ...d, ...patch } : d)));
  }
  protected async save(): Promise<void> {
    if (await this.run(() => this.api.setSchedule(this.days()))) this.ui.show(this.i.t('cal.saved'));
  }
  protected async leave(giveUp: boolean): Promise<void> {
    if (await this.run(() => this.api.addLeave(this.from(), this.to(), giveUp))) this.ui.show(this.i.t('cal.leave_ok'));
  }
  protected remove(id: string): void {
    void this.run(() => this.api.removeLeave(id));
  }

  private async run(fn: () => Promise<Schedule>): Promise<boolean> {
    if (this.busy()) return false;
    this.ui.begin();
    this.busy.set(true);
    try {
      const s = await fn();
      this.s.set(s);
      this.days.set(s.days);
      this.dirty.set(false);
      return true;
    } catch (e) {
      if (this.ui.errorCode(e) === 'jobs_on_leave') this.clash.set((e as HttpErrorResponse).error.details.jobs);
      else this.ui.error(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
