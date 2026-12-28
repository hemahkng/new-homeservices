import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Art, Icon, iconFor, LANGS, Prefs } from '@hs/web';
import { Page } from '../core/page';
import { Dialog, Switch } from '../shared/bits';

type Level = 'category' | 'subcategory' | 'service' | 'variant';
interface Variant { basePricePaise: number; minPricePaise: number; maxPricePaise: number; durationMin: number; warrantyDays: number; gstRate: number }
interface Node { id: string; code: string; active: boolean; names: Record<string, string>; keywords?: string; vendors?: number; variant?: Variant; children?: Node[] }
interface Rule { id: string; orgId: string | null; org: string | null; scopeType: string; scopeId: string | null; name: string | null; type: 'PERCENT' | 'FLAT'; value: number }
interface Form { level: Level; id?: string; parentId?: string; parentName?: string; names: Record<string, string>; keywords: string; active: boolean; price: number | null; min: number | null; max: number | null; mins: number; warranty: number; gst: number }
const NEXT: Record<Level, Level | null> = { category: 'subcategory', subcategory: 'service', service: 'variant', variant: null };

/** Head office's list of trades, services and prices, and the commission on each. */
@Component({
  imports: [Art, FormsModule, Icon, Dialog, Switch],
  template: `
    <div class="page"><div class="head"><h1>{{ i.t('menu.catalog') }}</h1><div class="tabs"><button type="button" [class.on]="tab() === 'services'" (click)="tab.set('services')">{{ i.t('menu.catalog') }}</button><button type="button" [class.on]="tab() === 'commission'" (click)="tab.set('commission')">{{ i.t('com.title') }}</button></div>
        @if (tab() === 'services') { <button type="button" class="btn" (click)="add('category')">+ {{ i.t('cat.add_category') }}</button> } @else { <button type="button" class="btn" (click)="addRule()">+ {{ i.t('com.add') }}</button> }</div>
      @if (tab() === 'services') {
        <p class="muted">{{ i.t('cat.intro') }}</p>
        <div class="row tools"><input type="search" class="find" [placeholder]="i.t('cat.find')" [attr.aria-label]="i.t('cat.find')" [ngModel]="q()" (ngModelChange)="q.set($event)" /><div class="tabs">@for (s of shows; track s) { <button type="button" [class.on]="show() === s" (click)="show.set(s)">{{ i.t('cat.f_' + s) }}</button> }</div></div>
        @if (!q().trim() && show() === 'all') {
          <div class="trades">@for (c of tree(); track c.id) {
            <div class="trade" [class.sel]="opened() === c.id" [class.dim]="!c.active"><button type="button" class="pick" [attr.aria-pressed]="opened() === c.id" (click)="opened.set(c.id)"><hs-art [name]="icon(c.code)" [fill]="true" sizes="260px" /><span class="nm"><b>{{ name(c) }}</b><span class="small muted">{{ i.t('cat.count', count(c)) }}</span></span></button><of-switch [on]="c.active" [label]="name(c) + ' – ' + i.t('cat.sell')" [disabled]="busy()" (flip)="turn('category', c, $event)" /></div>
          }</div>
        }
        @for (c of shown(); track c.id) {
          <section class="card stack"><div class="row"><hs-art [name]="icon(c.code)" [size]="44" /><h2 class="grow">{{ name(c) }}@if (!c.active) { <span class="pill bad">{{ i.t('cat.f_off') }}</span> }</h2><button type="button" class="btn quiet" (click)="edit('category', c)">{{ i.t('cat.edit') }}</button><button type="button" class="btn light" (click)="add('subcategory', c)">+ {{ i.t('cat.add_subcategory') }}</button></div>
            @for (s of c.children; track s.id) {
              <div class="sub"><div class="row"><h3 class="grow">{{ name(s) }}</h3><button type="button" class="btn quiet" (click)="edit('subcategory', s)">{{ i.t('cat.edit') }}</button><button type="button" class="btn quiet" (click)="add('service', s)">+ {{ i.t('cat.add_service') }}</button><of-switch [on]="s.active" [label]="name(s) + ' – ' + i.t('cat.sell')" [disabled]="busy()" (flip)="turn('subcategory', s, $event)" /></div>
                <div class="svcs">@for (v of s.children; track v.id) {
                  <div class="svc" [class.dim]="!v.active || !s.active || !c.active"><div class="row"><hs-art [name]="icon(v.code, s.code, c.code)" [size]="58" /><span class="grow"><b>{{ name(v) }}</b><br /><span class="small" [class.late]="!v.vendors" [class.muted]="v.vendors">{{ i.t(v.active && (!s.active || !c.active) ? 'cat.above_off' : v.vendors ? 'cat.vendors' : 'cat.no_vendors', { n: v.vendors ?? 0 }) }}</span></span><of-switch [on]="v.active" [label]="name(v) + ' – ' + i.t('cat.sell')" [disabled]="busy()" (flip)="turn('service', v, $event)" /></div>
                    @for (x of v.children; track x.id) { <div class="var row" [class.dim]="!x.active"><button type="button" class="grow" (click)="edit('variant', x)"><span>{{ name(x) }}</span><span class="muted small">{{ i.t('cat.mins', { n: x.variant!.durationMin }) }}</span></button><b class="num">{{ i.money(x.variant!.basePricePaise) }}</b>@if ((v.children?.length ?? 0) > 1) { <of-switch [on]="x.active" [label]="name(x) + ' – ' + i.t('cat.sell')" [disabled]="busy()" (flip)="turn('variant', x, $event)" /> }</div> }
                    <div class="row"><button type="button" class="btn quiet" (click)="edit('service', v)">{{ i.t('cat.edit') }}</button><button type="button" class="btn quiet" (click)="add('variant', v)">+ {{ i.t('cat.add_variant') }}</button></div></div>
                }</div></div>
            }</section>
        } @empty { @if (tree().length) { <p class="muted">{{ i.t('cat.none') }}</p> } }
      } @else {
        <section class="card stack"><p class="muted">{{ i.t('com.intro') }}</p>
          @for (r of rules(); track r.id) {
            <div class="row rule"><span class="grow"><b>{{ r.scopeType === 'DEFAULT' ? i.t('com.all') : r.name }}</b><br /><span class="muted small">{{ i.t('com.' + r.scopeType) }} · {{ r.org ?? i.t('app.all') }}</span></span><b class="num">{{ r.type === 'PERCENT' ? r.value + '%' : i.money(r.value) }}</b>
              @if (r.scopeType !== 'TIER' && r.scopeType !== 'MEMBERSHIP') { <button type="button" class="btn quiet" (click)="editRule(r)">{{ i.t('cat.edit') }}</button> }
              @if (!['TIER', 'MEMBERSHIP'].includes(r.scopeType) && (r.scopeType !== 'DEFAULT' || r.orgId)) { <button type="button" class="btn quiet" [disabled]="busy()" [attr.aria-label]="i.t('order.remove') + ' ' + (r.name ?? '')" (click)="removeRule(r)">✕</button> }</div>
          }</section>
      }
      <of-dialog style="--w: 700px" [open]="!!form()" [title]="form() ? i.t((form()!.id ? 'cat.t_edit_' : 'cat.add_') + form()!.level) + (form()!.parentName ? ' – ' + form()!.parentName : '') : ''" (closed)="form.set(null)">
        @if (form(); as f) {
          <form class="stack" (ngSubmit)="save()">
            <div class="row"><hs-icon [name]="preview()" [size]="28" /><p class="muted grow">{{ i.t('cat.names_help') }}</p></div>
            <div class="grid2">@for (l of langs; track l.code) { <label class="field"><span>{{ l.name }}@if (l.code !== 'en' && !f.names[l.code]?.trim()) { <i class="late"> · {{ i.t('cat.missing') }}</i> }</span><input maxlength="80" [name]="'n-' + l.code" [attr.lang]="l.code" [ngModel]="f.names[l.code] ?? ''" (ngModelChange)="setName(l.code, $event)" /></label> }</div>
            @if (f.level === 'service') { <label class="field"><span>{{ i.t('cat.words') }}</span><textarea name="kw" maxlength="1000" [ngModel]="f.keywords" (ngModelChange)="set({ keywords: $event })"></textarea><span class="muted small">{{ i.t('cat.words_sub') }}</span></label> }
            @if (f.level === 'variant') {
              <div class="grid2"><label class="field"><span>{{ i.t('cat.price') }}</span><input type="number" min="1" name="p" [ngModel]="f.price" (ngModelChange)="setPrice($event)" /></label><label class="field"><span>{{ i.t('cat.min') }}</span><input type="number" min="1" name="mi" [ngModel]="f.min" (ngModelChange)="set({ min: $event })" /></label><label class="field"><span>{{ i.t('cat.max') }}</span><input type="number" min="1" name="ma" [ngModel]="f.max" (ngModelChange)="set({ max: $event })" /></label>
                <label class="field"><span>{{ i.t('cat.time') }}</span><input type="number" min="5" max="600" step="5" name="du" [ngModel]="f.mins" (ngModelChange)="set({ mins: +$event })" /></label><label class="field"><span>{{ i.t('cat.warranty') }}</span><input type="number" min="0" max="730" name="wa" [ngModel]="f.warranty" (ngModelChange)="set({ warranty: +$event })" /></label><label class="field"><span>{{ i.t('cat.gst') }}</span><select name="gs" [ngModel]="f.gst" (ngModelChange)="set({ gst: +$event })">@for (g of [0, 5, 12, 18, 28, 40]; track g) { <option [ngValue]="g">{{ g }}%</option> }</select></label></div>
              <p class="muted">{{ i.t('cat.limits_help') }}</p>
              @if (!priceOk()) { <p class="late">{{ i.t('errors.price_order') }}</p> }
            }
            @if (f.id) { <label class="row"><input type="checkbox" name="ac" [ngModel]="f.active" (ngModelChange)="set({ active: $event })" />{{ i.t('cat.active') }}</label> }
            <div class="row"><button type="button" class="btn quiet" (click)="form.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || !f.names['en']?.trim() || !priceOk()">{{ i.t('common.save') }}</button></div></form>
        }
      </of-dialog>
      <of-dialog [open]="!!rule()" [title]="i.t('com.title')" (closed)="rule.set(null)">
        @if (rule(); as r) {
          <form class="stack" (ngSubmit)="saveRule()">
            <label class="field"><span>{{ i.t('com.where') }}</span><select name="place" [disabled]="!!r.id" [ngModel]="r.place" (ngModelChange)="setRule({ place: $event })"><option value="DEFAULT:">{{ i.t('com.all') }}</option>@for (p of places(); track p.key) { <option [value]="p.key">{{ p.text }}</option> }</select></label>
            <label class="field"><span>{{ i.t('app.branch') }}</span><select name="org" [disabled]="!!r.id" [ngModel]="r.orgId" (ngModelChange)="setRule({ orgId: $event })"><option value="">{{ i.t('app.all') }}</option>@for (o of office.orgs(); track o.id) { <option [value]="o.id">{{ o.name }}</option> }</select></label>
            <div class="grid2"><label class="field"><span>{{ i.t('com.kind') }}</span><select name="ty" [ngModel]="r.type" (ngModelChange)="setRule({ type: $event })"><option value="PERCENT">{{ i.t('com.percent') }}</option><option value="FLAT">{{ i.t('com.flat') }}</option></select></label><label class="field"><span>{{ r.type === 'PERCENT' ? '%' : '₹' }}</span><input type="number" min="0" step="0.5" name="va" [ngModel]="r.value" (ngModelChange)="setRule({ value: $event })" /></label></div>
            <p class="muted">{{ i.t('com.new_only') }}</p>
            <div class="row"><button type="button" class="btn quiet" (click)="rule.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || r.value === null || r.value < 0 || (r.type === 'PERCENT' && r.value > 100)">{{ i.t('common.save') }}</button></div></form>
        }
      </of-dialog>
    </div>
  `,
  styles: `
    .head .tabs { flex: none; } .find { min-height: 42px; width: 280px; max-width: 100%; padding: 6px 14px; border: 1px solid var(--edge); border-radius: 12px; background: #fff; } .tools { flex-wrap: wrap; }
    .trades { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; } .trade { position: relative; border-radius: 16px; overflow: hidden; background: var(--card); border: 1px solid var(--line); box-shadow: var(--lift); } .trade.sel { border-color: var(--brinjal); box-shadow: 0 0 0 2px var(--brinjal); } .trade of-switch { position: absolute; top: 10px; right: 10px; padding: 3px; border-radius: 18px; background: #fff; }
    .pick { display: grid; grid-template-rows: 104px auto; width: 100%; padding: 0; border: 0; background: none; text-align: left; } .nm { display: grid; padding: 10px 14px 13px; } .dim hs-art { filter: grayscale(1); opacity: 0.55; } .dim b, .dim h3 { color: var(--muted); }
    h2 .pill { margin-left: 10px; vertical-align: middle; } h3 { font-size: 16px; } .sub { border-top: 1px solid var(--line); padding-top: 12px; display: grid; gap: 10px; }
    .svcs { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); gap: 12px; align-items: start; } .svc { border: 1px solid var(--line); border-radius: 14px; padding: 12px; display: grid; gap: 6px; } .svc.dim { background: var(--paper); }
    .var { border-top: 1px dashed var(--line); padding-top: 6px; } .var > button { display: grid; text-align: left; background: none; border: 0; padding: 2px 0; } .var > button:hover span:first-child { color: var(--brinjal); text-decoration: underline; } .var.dim > * { opacity: 0.6; } .var of-switch { opacity: 1 !important; }
    .late { color: var(--bad); font-style: normal; } .rule { border-top: 1px solid var(--line); padding-top: 8px; } input[type='checkbox'] { width: 22px; height: 22px; }
  `,
})
export class CatalogPage extends Page {
  protected readonly icon = iconFor;
  private readonly prefs = inject(Prefs);
  protected readonly langs = [...LANGS].sort((a, b) => Number(b.code === 'en') - Number(a.code === 'en'));
  protected readonly tree = signal<Node[]>([]);
  protected readonly rules = signal<Rule[]>([]);
  protected readonly opened = signal<string | null>(null);
  protected readonly form = signal<Form | null>(null);
  protected readonly rule = signal<{ id?: string; place: string; orgId: string; type: 'PERCENT' | 'FLAT'; value: number | null } | null>(null);
  /** The drawing customers will see: chosen from the English name, or from the trade above it. */
  protected readonly preview = computed(() => {
    const f = this.form()!;
    const slug = (s = '') => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const up = this.path(f.id ?? f.parentId);
    return iconFor(slug(f.names['en']), ...up);
  });
  protected readonly priceOk = computed(() => {
    const f = this.form();
    if (f?.level !== 'variant') return true;
    return !!f.min && !!f.price && !!f.max && f.min > 0 && f.min <= f.price && f.price <= f.max;
  });
  protected readonly places = computed(() =>
    this.tree().flatMap((c) => [
      { key: `CATEGORY:${c.id}`, text: this.name(c) },
      ...(c.children ?? []).flatMap((s) => [
        { key: `SUBCATEGORY:${s.id}`, text: `${this.name(c)} › ${this.name(s)}` },
        ...(s.children ?? []).flatMap((v) => [{ key: `SERVICE:${v.id}`, text: `${this.name(c)} › ${this.name(s)} › ${this.name(v)}` }, ...(v.children ?? []).map((x) => ({ key: `VARIANT:${x.id}`, text: `${this.name(v)} › ${this.name(x)}` }))]),
      ]),
    ]),
  );
  protected readonly tab = signal<'services' | 'commission'>('services');
  protected readonly shows = ['all', 'on', 'off'] as const;
  protected readonly show = signal<'all' | 'on' | 'off'>('all');
  protected readonly q = signal('');
  /** The chosen trade; while searching or filtering, every trade with a match. */
  protected readonly shown = computed(() => {
    const words = this.q().toLowerCase().trim().split(/\s+/).filter(Boolean);
    const show = this.show();
    const tree = this.tree();
    if (!words.length && show === 'all') return tree.filter((c) => c.id === this.opened());
    const text = (n: Node): string => [...Object.values(n.names), n.keywords ?? ''].join(' ').toLowerCase();
    return tree.map((c) => ({
      ...c,
      children: c.children?.map((s) => ({
        ...s,
        children: s.children?.filter((v) => {
          const on = c.active && s.active && v.active && !!v.children?.some((x) => x.active);
          const has = [text(c), text(s), text(v), ...(v.children ?? []).map(text)].join(' ');
          return (show === 'all' || (show === 'on') === on) && words.every((w) => has.includes(w));
        }),
      })).filter((s) => s.children?.length),
    })).filter((c) => c.children?.length);
  });
  constructor() {
    super();
    void this.act(async () => {
      await this.load();
      this.opened.set(this.tree()[0]?.id ?? null);
    });
  }
  protected count(c: Node): { a: number; b: number } {
    const all = (c.children ?? []).flatMap((s) => (s.children ?? []).map((v) => c.active && s.active && v.active));
    return { a: all.filter(Boolean).length, b: all.length };
  }
  /** Saved at once. Nothing is lost by switching off: names and prices stay, and booked work goes on. */
  protected turn(level: Level, n: Node, active: boolean): void {
    void this.act(async () => {
      await this.office.send('PUT', `catalog/${level}/${n.id}`, { names: n.names, active });
      await this.load();
      this.ui.show(this.i.t(active ? 'cat.now_on' : 'cat.now_off', { n: this.name(n) }));
    });
  }
  private async load(): Promise<void> {
    const [t, r] = await Promise.all([this.office.get<Node[]>('catalog'), this.office.get<Rule[]>('commission')]);
    this.tree.set(t);
    this.rules.set(r.sort((a, b) => Number(b.scopeType === 'DEFAULT') - Number(a.scopeType === 'DEFAULT')));
  }
  protected name(n: Node): string {
    return n.names[this.prefs.lang()] ?? n.names['en'] ?? n.code;
  }
  /** Codes from this item up to its trade. */
  private path(id?: string): string[] {
    const walk = (nodes: Node[], above: string[]): string[] | null => {
      for (const n of nodes) {
        const here = [n.code, ...above];
        if (n.id === id) return here;
        const deeper = walk(n.children ?? [], here);
        if (deeper) return deeper;
      }
      return null;
    };
    return walk(this.tree(), []) ?? [];
  }

  protected add(level: Level, parent?: Node): void {
    this.form.set({ level, parentId: parent?.id, parentName: parent && this.name(parent), names: {}, keywords: '', active: true, price: null, min: null, max: null, mins: 30, warranty: 30, gst: 18 });
  }
  protected edit(level: Level, n: Node): void {
    const v = n.variant;
    this.form.set({ level, id: n.id, names: { ...n.names }, keywords: n.keywords ?? '', active: n.active, price: v ? v.basePricePaise / 100 : null, min: v ? v.minPricePaise / 100 : null, max: v ? v.maxPricePaise / 100 : null, mins: v?.durationMin ?? 30, warranty: v?.warrantyDays ?? 30, gst: v?.gstRate ?? 18 });
  }
  protected set(p: Partial<Form>): void {
    this.form.update((f) => f && { ...f, ...p });
  }
  protected setName(lang: string, text: string): void {
    this.set({ names: { ...this.form()!.names, [lang]: text } });
  }
  /** For a new item the limits follow the price (−20%, +30%) until someone types them. */
  protected setPrice(price: number | null): void {
    const f = this.form()!;
    const auto = (p: number | null, k: number) => (p ? Math.round(p * k) : null);
    const follows = !f.id && f.min === auto(f.price, 0.8) && f.max === auto(f.price, 1.3);
    this.set(follows ? { price, min: auto(price, 0.8), max: auto(price, 1.3) } : { price });
  }
  protected save(): void {
    const f = this.form()!;
    void this.act(async () => {
      const body = {
        names: f.names, active: f.active,
        ...(f.level === 'service' && { keywords: f.keywords }),
        ...(f.level === 'variant' && { variant: { basePricePaise: this.paise(f.price), minPricePaise: this.paise(f.min), maxPricePaise: this.paise(f.max), durationMin: f.mins, warrantyDays: f.warranty, gstRate: f.gst } }),
      };
      const r = f.id
        ? await this.office.send<{ id: string; branchPricesOutside: number }>('PUT', `catalog/${f.level}/${f.id}`, body)
        : await this.office.send<{ id: string; branchPricesOutside?: number }>('POST', `catalog/${f.level}`, { ...body, parentId: f.parentId });
      this.form.set(null);
      await this.load();
      if (f.level === 'category') this.opened.set(r.id);
      this.ui.show(r.branchPricesOutside ? this.i.t('cat.outside', { n: r.branchPricesOutside }) : this.i.t('common.saved'));
      // Nothing can be sold until there is a price, so go straight to the next step
      const next = NEXT[f.level];
      if (!f.id && next) this.add(next, { id: r.id, code: '', active: true, names: f.names });
    });
  }

  protected addRule(): void {
    this.rule.set({ place: 'DEFAULT:', orgId: '', type: 'PERCENT', value: null });
  }
  protected editRule(r: Rule): void {
    this.rule.set({ id: r.id, place: `${r.scopeType}:${r.scopeId ?? ''}`, orgId: r.orgId ?? '', type: r.type, value: r.type === 'FLAT' ? r.value / 100 : r.value });
  }
  protected setRule(p: Partial<{ place: string; orgId: string; type: 'PERCENT' | 'FLAT'; value: number | null }>): void {
    this.rule.update((r) => r && { ...r, ...p });
  }
  protected saveRule(): void {
    const r = this.rule()!;
    const [scopeType, scopeId] = r.place.split(':');
    void this.act(async () => {
      await this.office.send('PUT', 'commission', { orgId: r.orgId || undefined, scopeType, scopeId: scopeId || undefined, type: r.type, value: r.type === 'FLAT' ? this.paise(r.value) : Number(r.value) });
      this.rule.set(null);
      await this.load();
    }, 'common.saved');
  }
  protected removeRule(r: Rule): void {
    void this.act(async () => {
      await this.office.send('DELETE', `commission/${r.id}`);
      await this.load();
    }, 'common.saved');
  }
}
