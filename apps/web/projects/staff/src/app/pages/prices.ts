import { Component, computed, effect, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Art, iconFor } from '@hs/web';
import { Page } from '../core/page';
import { Switch } from '../shared/bits';

interface Row { variantId: string; code: string; category: string; service: string; name: string; hqPaise: number; minPaise: number; maxPaise: number; ownPaise: number | null; chargedPaise: number; active: boolean; rupees: number; dirty: boolean }

@Component({
  imports: [Art, FormsModule, Switch],
  template: `
    <div class="page"><h1>{{ i.t('menu.prices') }}</h1>
      @if (!office.orgId()) { <p class="note">{{ i.t('app.pick_branch') }}</p> } @else {
        <p class="muted">{{ i.t('prices.intro') }}</p>
        <input type="search" class="find" [placeholder]="i.t('cat.find')" [attr.aria-label]="i.t('cat.find')" [ngModel]="q()" (ngModelChange)="q.set($event)" />
        <div class="tbl"><table><thead><tr><th>{{ i.t('prices.service') }}</th><th class="num">{{ i.t('prices.hq') }}</th><th>{{ i.t('prices.limits') }}</th><th>{{ i.t('prices.here') }}</th><th>{{ i.t('prices.sold') }}</th><th></th></tr></thead><tbody>
          @for (g of groups(); track g.key) {
            <tr class="g"><th colspan="4"><span class="row"><hs-art [name]="icon(g.rows[0].code)" [size]="44" /><span><b>{{ g.service }}</b><br /><span class="muted small">{{ g.category }}</span></span></span></th><th colspan="2"><of-switch [on]="g.on" [label]="g.service + ' – ' + i.t('prices.sold')" [disabled]="busy()" (flip)="sell(g.rows, $event, g.service)" /></th></tr>
            @for (r of g.rows; track r.variantId) { <tr [class.off]="!r.active"><td>{{ r.name }}</td><td class="num">{{ i.money(r.hqPaise) }}</td><td>{{ i.money(r.minPaise) }} – {{ i.money(r.maxPaise) }}</td>
              <td><input type="number" [min]="r.minPaise / 100" [max]="r.maxPaise / 100" [attr.aria-label]="i.t('prices.here') + ' ' + r.name" [class.wrong]="wrong(r)" [ngModel]="r.rupees" (ngModelChange)="edit(r, { rupees: +$event })" /></td><td>@if (g.rows.length > 1) { <of-switch [on]="r.active" [label]="r.name + ' – ' + i.t('prices.sold')" [disabled]="busy()" (flip)="sell([r], $event, r.name)" /> }</td><td>@if (r.dirty) { <button type="button" class="btn" [disabled]="busy() || wrong(r)" (click)="save(r)">{{ i.t('common.save') }}</button> }</td></tr> }
          }
        </tbody></table></div>
      }
    </div>
  `,
  styles: `.find { justify-self: start; width: 280px; max-width: 100%; min-height: 42px; padding: 6px 14px; border: 1px solid var(--edge); border-radius: 12px; background: #fff; } .g th { background: var(--card) !important; color: var(--ink) !important; font-size: 15px !important; font-weight: 400 !important; padding-top: 18px; } .g b { font-weight: 600; } td:first-child { padding-left: 74px; } input[type='number'] { width: 104px; min-height: 40px; padding: 6px 10px; border: 1px solid var(--edge); border-radius: 10px; font-weight: 600; } .wrong { border-color: var(--bad) !important; color: var(--bad); } .off td:nth-child(-n + 4) { opacity: 0.45; } td:last-child { min-width: 90px; } @media (max-width: 860px) { td:first-child { padding-left: 16px; } }`,
})
export class PricesPage extends Page {
  protected readonly rows = signal<Row[]>([]);
  protected readonly icon = iconFor;
  protected readonly q = signal('');
  /** The price lines under their service, so that a whole service can be switched off here. */
  protected readonly groups = computed(() => {
    const words = this.q().toLowerCase().trim().split(/\s+/).filter(Boolean);
    const out = new Map<string, { key: string; service: string; category: string; rows: Row[]; on: boolean }>();
    for (const r of this.rows()) {
      if (!words.every((w) => `${r.category} ${r.service} ${r.name} ${r.code}`.toLowerCase().includes(w))) continue;
      const key = `${r.category}|${r.service}`;
      const g = out.get(key) ?? { key, service: r.service, category: r.category, rows: [], on: false };
      g.rows.push(r);
      g.on ||= r.active;
      out.set(key, g);
    }
    return [...out.values()];
  });
  constructor() {
    super();
    effect(() => {
      const orgId = this.office.orgId();
      this.i.t('app.name'); // names follow the language
      if (orgId) void this.act(() => this.load(orgId));
    });
  }
  private async load(orgId: string): Promise<void> {
    this.rows.set((await this.office.get<Row[]>('prices', { orgId })).map((r) => ({ ...r, rupees: r.chargedPaise / 100, dirty: false })));
  }
  protected wrong(r: Row): boolean {
    return this.paise(r.rupees) < r.minPaise || this.paise(r.rupees) > r.maxPaise;
  }
  protected edit(r: Row, p: Partial<Row>): void {
    this.rows.update((rows) => rows.map((x) => (x.variantId === r.variantId ? { ...x, ...p, dirty: true } : x)));
  }
  private put(r: Row, rupees: number, active: boolean): Promise<unknown> {
    return this.office.send('PUT', `prices/${r.variantId}`, { orgId: this.office.orgId(), pricePaise: this.paise(rupees), active });
  }
  protected save(r: Row): void {
    void this.act(async () => {
      await this.put(r, r.rupees, r.active);
      this.rows.update((rows) => rows.map((x) => (x.variantId === r.variantId ? { ...x, chargedPaise: this.paise(r.rupees), dirty: false } : x)));
    }, 'common.saved');
  }
  /** Saved at once, at the price that is charged now; a price being typed stays unsaved. */
  protected sell(list: Row[], active: boolean, name: string): void {
    void this.act(async () => {
      for (const r of list) {
        await this.put(r, r.chargedPaise / 100, active);
        this.rows.update((rows) => rows.map((x) => (x.variantId === r.variantId ? { ...x, active } : x)));
      }
      this.ui.show(this.i.t(active ? 'prices.on' : 'prices.off', { n: name }));
    });
  }
}
