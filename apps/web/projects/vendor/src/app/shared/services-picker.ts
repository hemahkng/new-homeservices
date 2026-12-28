import { Component, inject, input, model } from '@angular/core';
import { Art, I18n, Icon, iconFor, Speak } from '@hs/web';
import { Category } from '../core/api';

/** Tick the work you can do, by picture. */
@Component({
  selector: 'hs-services-picker',
  imports: [Art, Icon, Speak],
  template: `
    @for (c of catalog(); track c.id) {
      <section class="stack">
        <h2 class="row"><hs-art [name]="icon(c.code)" [size]="40" />{{ c.name }}</h2>
        <div class="tiles">@for (sub of c.subcategories; track sub.id) {
          @for (s of sub.services; track s.id) {
            <div class="card row" [class.on]="picked().includes(s.id)">
              <button type="button" role="checkbox" class="grow" [attr.aria-checked]="picked().includes(s.id)" (click)="toggle(s.id)">
                <hs-art [name]="icon(s.code, c.code)" [size]="56" /><b class="grow">{{ s.name }}</b>
                @if (waiting().includes(s.id)) { <span class="small tag">{{ i.t('me.skill_waiting') }}</span> }
                <span class="tick">@if (picked().includes(s.id)) { <hs-icon name="check" [size]="24" /> }</span>
              </button>
              <hs-speak [text]="s.name" />
            </div>
          }
        }</div>
      </section>
    }
  `,
  styles: `
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr)); gap: 12px; }
    :host { display: grid; gap: 20px; } h2 hs-icon, .card hs-icon { color: var(--brinjal); }
    .card { padding: 0 10px 0 0; border-width: 2px; } .card.on { border-color: var(--go); background: var(--go-soft); }
    .card > button { display: flex; align-items: center; gap: 14px; min-height: 74px; padding: 10px 14px; background: none; border: 0; text-align: left; }
    .tick { width: 34px; height: 34px; border-radius: 50%; border: 2px solid var(--edge); background: #fff; } .tick { display: grid; place-items: center; } .on .tick { border: 0; } .on .tick hs-icon { color: var(--go); }
    .tag { background: var(--turmeric); padding: 2px 8px; border-radius: 8px; }
  `,
})
export class ServicesPicker {
  readonly catalog = input.required<Category[]>();
  readonly picked = model.required<string[]>();
  readonly waiting = input<string[]>([]);
  protected readonly i = inject(I18n);
  protected readonly icon = iconFor;
  protected toggle(id: string): void {
    this.picked.update((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  }
}
