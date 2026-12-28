import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { COMPLAINT_KINDS, ComplaintKind, RATING_TAGS } from '@hs/shared';
import { I18n, Icon, openFile, prepare, Speak, takePhoto, Ui, Voice } from '@hs/web';
import { Api } from '../core/api';
import { Invoice, Order } from '../core/models';

const KIND_ICON: Record<ComplaintKind, string> = { NOT_FIXED: 'tool', LATE: 'clock', OVERCHARGED: 'cash', WRONG_FEE: 'cash', DAMAGE: 'cross', BEHAVIOUR: 'user', THEFT: 'lock', OTHER: 'headset' };

/** After the job: stars, the bill, and telling us when something is wrong. Works with pictures and voice alone. */
@Component({
  selector: 'hs-after',
  imports: [FormsModule, Icon, Speak],
  template: `
    @if (o().canRate) {
      <section class="card stack rate"><div class="row"><h2 class="grow">{{ i.t('rate.ask', { n: o().vendor?.name ?? '' }) }}</h2><hs-speak [text]="i.t('rate.ask', { n: o().vendor?.name ?? '' })" /></div>
        <div class="stars" role="radiogroup" [attr.aria-label]="i.t('rate.ask', { n: '' })">@for (n of [1, 2, 3, 4, 5]; track n) { <button type="button" role="radio" [attr.aria-checked]="stars() === n" [attr.aria-label]="i.t('rate.stars', { n })" [class.on]="stars() >= n" (click)="pick(n)"><hs-icon name="star" [size]="28" /></button> }</div>
        @if (stars()) {
          <p class="center"><b>{{ i.t('rate.' + stars()) }}</b></p>
          <div class="tags">@for (t of tags(); track t) { <button type="button" [class.on]="picked().includes(t)" [attr.aria-pressed]="picked().includes(t)" (click)="toggle(t)">{{ i.t('rate.' + t) }}</button> }</div>
          <textarea maxlength="500" rows="2" [placeholder]="i.t('rate.more')" [attr.aria-label]="i.t('rate.more')" [(ngModel)]="comment"></textarea>
          <button type="button" class="btn block" [disabled]="busy()" (click)="rate()">{{ i.t('rate.send') }}</button>
        }</section>
    } @else if (o().rating; as r) { <section class="card row"><span class="grow">{{ i.t('rate.given') }}</span><span class="mini" [attr.aria-label]="i.t('rate.stars', { n: r.stars })">@for (n of [1, 2, 3, 4, 5]; track n) { <hs-icon name="star" [class.off]="n > r.stars" [size]="24" /> }</span></section> }

    @if (o().invoices.length) {
      <section class="card pad0">@for (b of o().invoices; track b.id) { <button type="button" class="row bill" [disabled]="busy()" (click)="open(b)"><hs-icon name="list" [size]="24" /><span class="grow"><b>{{ i.t('bill.' + b.kind) }}</b><br /><span class="muted small">{{ b.number }}</span></span><span class="num">{{ i.money(b.totalPaise) }}</span><hs-icon name="next" [size]="18" /></button> }</section>
    }

    @for (c of o().complaints; track c.id) {
      <section class="card stack" [class.open]="c.status !== 'RESOLVED'"><div class="row"><hs-icon [name]="icon[c.kind]" [size]="24" /><span class="grow"><b>{{ i.t('wrong.' + c.kind) }}</b><br /><span class="muted">{{ i.t(c.status === 'RESOLVED' ? 'wrong.done' : 'wrong.working') }}</span></span><hs-speak [text]="i.t('wrong.' + c.kind) + '. ' + (c.resolution ?? i.t('wrong.working'))" /></div>
        @if (c.resolution) { <p>{{ c.resolution }}</p> }
        @if (c.status !== 'RESOLVED' && c.photos < 4) { <button type="button" class="btn light" [disabled]="busy()" (click)="photo(c.id)"><hs-icon name="camera" [size]="22" />{{ i.t('wrong.photo') }}@if (c.photos) { ({{ c.photos }}) }</button> }</section>
    }
    @if (o().canComplain) {
      @if (telling()) {
        <section class="card stack"><div class="row"><h2 class="grow">{{ i.t('wrong.ask') }}</h2><hs-speak [text]="i.t('wrong.ask')" /></div>
          <div class="kinds" role="radiogroup">@for (k of kinds(); track k) { <button type="button" role="radio" [attr.aria-checked]="kind() === k" [class.on]="kind() === k" (click)="choose(k)"><hs-icon [name]="icon[k]" [size]="26" /><span>{{ i.t('wrong.' + k) }}</span></button> }</div>
          @if (kind()) { <textarea maxlength="1000" rows="3" [placeholder]="i.t('wrong.text')" [attr.aria-label]="i.t('wrong.text')" [(ngModel)]="text"></textarea><button type="button" class="btn block" [disabled]="busy()" (click)="send()">{{ i.t('wrong.send') }}</button> }
          <button type="button" class="btn light" (click)="telling.set(false)">{{ i.t('common.close') }}</button></section>
      } @else { <button type="button" class="btn light block" (click)="tell()"><hs-icon name="headset" [size]="22" />{{ i.t('wrong.button') }}</button> }
    }
  `,
  styles: `
    :host { display: grid; gap: inherit; } hs-icon { color: var(--brinjal); } .stars { display: flex; justify-content: space-between; } .stars hs-icon, .mini hs-icon { color: var(--star); } .stars button { flex: 1; padding: 6px 0; border: 0; background: none; } .stars .on { --solid: currentColor; }
    .mini { display: flex; --solid: currentColor; } .mini .off { --solid: transparent; opacity: 0.5; } .tags { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; } .tags button { min-height: 46px; padding: 6px 16px; border-radius: 23px; border: 1px solid var(--line); background: var(--card); font-weight: 600; } .tags .on { background: var(--brinjal); border-color: var(--brinjal); color: #fff; }
    textarea { width: 100%; padding: 12px 14px; border: 1px solid var(--edge); border-radius: 12px; background: #fff; color: var(--ink); font: inherit; } .bill { width: 100%; padding: 14px 16px; border: 0; background: none; text-align: left; color: var(--ink); } .bill + .bill { border-top: 1px solid var(--line); }
    .kinds { display: grid; grid-template-columns: repeat(auto-fill, minmax(136px, 1fr)); gap: 10px; } .kinds button { display: grid; justify-items: center; gap: 6px; padding: 14px 8px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); font-weight: 600; text-align: center; font-size: 0.92em; overflow-wrap: anywhere; } .kinds .on { border-color: var(--brinjal); background: var(--brinjal-soft); } .open { border: 1px solid var(--star); }
  `,
})
export class After {
  readonly o = input.required<Order>();
  /** Something was sent: the page should load the order again. */
  readonly changed = output<void>();
  protected readonly i = inject(I18n);
  protected readonly icon = KIND_ICON;
  protected readonly busy = signal(false);
  protected readonly stars = signal(0);
  protected readonly picked = signal<string[]>([]);
  protected readonly comment = signal('');
  protected readonly tags = computed<readonly string[]>(() => (this.stars() >= 4 ? RATING_TAGS.good : RATING_TAGS.bad));
  protected readonly telling = signal(false);
  protected readonly kind = signal<ComplaintKind | null>(null);
  protected readonly text = signal('');
  /** Only what can have happened: no fee, no fee complaint; nobody came, nothing broken. */
  protected readonly kinds = computed(() => {
    const visited = !!this.o().timeline.some((t) => t.status === 'ARRIVED');
    return COMPLAINT_KINDS.filter((k) => (k === 'WRONG_FEE' ? !!this.o().fee : ['NOT_FIXED', 'DAMAGE', 'THEFT', 'OVERCHARGED'].includes(k) ? visited : true));
  });
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);
  private readonly voice = inject(Voice);

  protected pick(n: number): void {
    if (this.stars() >= 4 !== n >= 4) this.picked.set([]);
    this.stars.set(n);
    this.voice.prompt(this.i.t('rate.' + n));
  }
  protected toggle(t: string): void {
    this.picked.update((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));
  }
  protected choose(k: ComplaintKind): void {
    this.kind.set(k);
    this.voice.prompt(this.i.t('wrong.' + k));
  }
  protected tell(): void {
    this.kind.set(null);
    this.text.set('');
    this.telling.set(true);
    this.voice.prompt(this.i.t('wrong.ask'));
  }

  protected rate(): void {
    void this.act(() => this.api.rate(this.o().id, { stars: this.stars(), tags: this.picked(), comment: this.comment().trim() || undefined }), 'rate.thanks');
  }
  protected send(): void {
    void this.act(async () => {
      await this.api.complain(this.o().id, { kind: this.kind()!, text: this.text().trim() || undefined });
      this.telling.set(false);
    }, 'wrong.sent');
  }
  protected photo(id: string): void {
    void this.act(async () => {
      const p = await takePhoto();
      if (p) await this.api.complaintPhoto(id, await prepare(p));
    });
  }
  protected open(b: Invoice): void {
    void this.act(async () => openFile(await this.api.invoice(b.id), `${b.number}.pdf`), undefined, false);
  }

  private async act(fn: () => Promise<unknown>, done?: string, reload = true): Promise<void> {
    if (this.busy()) return;
    this.ui.begin();
    this.busy.set(true);
    try {
      await fn();
      if (done) this.ui.show(this.i.t(done));
      if (reload) this.changed.emit();
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
