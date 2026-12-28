import { Component, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { LANGS } from '@hs/web';
import { Page } from '../core/page';
import { Dialog, PinMap } from '../shared/bits';

interface Branch { id: string; code: string; name: string; type: string; status: string; statusReason: string | null; shareModel: string; sharePct: number; pincodes: string[]; area: { lat: number; lng: number; radiusKm: number } | null; vendors: number; hqDuePaise: number; overduePaise: number; dueDays: number; bill: { legalName: string | null; gstin: string | null; address: string | null }; paymentKeyId: string | null; hasAdmin: boolean }
const EMPTY = { code: '', name: '', localName: '', type: 'FRANCHISE', lang: 'ta', shareModel: 'COMMISSION_SHARE', sharePct: 30, pins: '', lat: 12.9165, lng: 79.1325, radiusKm: 10 };

@Component({
  imports: [FormsModule, RouterLink, Dialog, PinMap],
  template: `
    <div class="page"><div class="head"><h1>{{ i.t('menu.branches') }}</h1>@if (office.can('org.manage')) { <button type="button" class="btn" (click)="open()">{{ i.t('br.new') }}</button> }</div>
      @for (b of list(); track b.id) {
        <section class="card stack"><div class="row wrapx"><div class="grow"><h2>{{ b.name }} <span class="muted">{{ b.code }}</span> <span class="pill" [class.go]="b.status === 'LIVE'" [class.wait]="b.status === 'WARNED' || b.status === 'DRAFT'" [class.bad]="['PAUSED', 'SUSPENDED', 'CLOSED'].includes(b.status)">{{ i.t('org.' + b.status) }}</span></h2>
              <span class="muted">{{ i.t('br.' + b.type) }} · {{ b.type === 'HQ_OWNED' ? i.t('br.all_ours') : i.t('br.' + b.shareModel, { n: b.sharePct }) }} · {{ i.t('br.vendors', { n: b.vendors }) }}</span> @if (b.type !== 'HQ_OWNED' && office.can('org.manage')) { <button type="button" class="btn quiet" (click)="editShare(b)">{{ i.t('br.share_change') }}</button> }</div>
            @if (b.type !== 'HQ_OWNED') { <div class="due"><span class="muted small">{{ i.t('br.due') }}</span><b class="num">{{ i.money(b.hqDuePaise) }}</b>@if (b.overduePaise > 0) { <span class="late small">{{ i.t('money.overdue', { p: i.money(b.overduePaise) }) }}</span> }</div> }
            @if (b.status !== 'DRAFT' && office.can('org.status')) { <button type="button" class="btn light" (click)="ask(b)">{{ i.t('br.change') }}</button> }</div>
          <span class="muted small">{{ i.t('br.bill') }}: {{ b.bill.legalName ?? '—' }}, {{ b.bill.gstin ?? i.t('br.no_gst') }} @if (office.can('org.manage')) { <button type="button" class="btn quiet" (click)="editBill(b)">{{ i.t('br.change_keys') }}</button> }</span>
          <span class="muted small">{{ i.t('br.place') }}: @if (b.area; as a) { {{ i.t('br.around', { n: a.radiusKm }) }} }@if (b.pincodes.length) { · {{ i.t('br.n_pins', { n: b.pincodes.length }) }} } @if (office.can('org.manage')) { <button type="button" class="btn quiet" (click)="editArea(b)">{{ i.t('br.change_keys') }}</button> }</span>
          @if (b.statusReason && b.status !== 'LIVE') { <p class="note">{{ b.statusReason }}</p> }
          @if (b.status === 'DRAFT') { <ul class="todo"><li class="done">✓ {{ i.t('br.t_area') }}</li>
              <li [class.done]="b.paymentKeyId">{{ b.paymentKeyId ? '✓' : '○' }} {{ i.t('br.t_pay') }} @if (!b.paymentKeyId) { <button type="button" class="btn quiet" (click)="paying.set(b)">{{ i.t('br.add') }}</button> }</li>
              <li [class.done]="b.hasAdmin">{{ b.hasAdmin ? '✓' : '○' }} {{ i.t('br.t_admin') }} @if (!b.hasAdmin) { <a class="btn quiet" routerLink="/staff" [queryParams]="{ org: b.id }">{{ i.t('br.add') }}</a> }</li></ul>
            <button type="button" class="btn sun live" [disabled]="busy() || !b.paymentKeyId || !b.hasAdmin" (click)="status(b, 'LIVE', 'Launch checklist done')">{{ i.t('br.go') }}</button> }
          @else { <span class="muted small">{{ i.t('br.keys') }}: {{ b.paymentKeyId ?? '—' }} @if (office.can('org.manage')) { <button type="button" class="btn quiet" (click)="paying.set(b)">{{ i.t('br.change_keys') }}</button> }</span> }
        </section>
      }
      <of-dialog style="--w: 760px" [open]="creating()" [title]="i.t('br.new')" (closed)="creating.set(false)">
        <form class="stack" (ngSubmit)="create()"><div class="grid2">
            <label class="field"><span>{{ i.t('br.name') }}</span><input name="n" maxlength="60" [ngModel]="f().name" (ngModelChange)="set({ name: $event })" /></label>
            <label class="field"><span>{{ i.t('br.code') }}</span><input name="c" maxlength="5" [ngModel]="f().code" (ngModelChange)="set({ code: $event.toUpperCase() })" /></label>
            <label class="field"><span>{{ i.t('br.lang') }}</span><select name="l" [ngModel]="f().lang" (ngModelChange)="set({ lang: $event })">@for (l of langs; track l.code) { <option [value]="l.code">{{ l.name }}</option> }</select></label>
            @if (f().lang !== 'en') { <label class="field"><span>{{ i.t('br.local') }}</span><input name="ln" maxlength="60" [ngModel]="f().localName" (ngModelChange)="set({ localName: $event })" /></label> }
            <label class="field"><span>{{ i.t('br.who') }}</span><select name="t" [ngModel]="f().type" (ngModelChange)="set({ type: $event })"><option value="FRANCHISE">{{ i.t('br.FRANCHISE') }}</option><option value="HQ_OWNED">{{ i.t('br.HQ_OWNED') }}</option></select></label>
            @if (f().type === 'FRANCHISE') { <label class="field"><span>{{ i.t('br.share') }}</span><select name="m" [ngModel]="f().shareModel" (ngModelChange)="set({ shareModel: $event })"><option value="COMMISSION_SHARE">{{ i.t('br.of_commission') }}</option><option value="GMV_SHARE">{{ i.t('br.of_sales') }}</option></select></label><label class="field"><span>{{ i.t('br.pct') }}</span><input type="number" min="0" max="100" name="p" [ngModel]="f().sharePct" (ngModelChange)="set({ sharePct: +$event })" /></label> }
          </div>
          <p class="muted">{{ i.t('br.area_help') }}</p><of-map [at]="f()" [km]="f().radiusKm" (moved)="set($event)" />
          <div class="grid2"><label class="field"><span>{{ i.t('br.radius') }}</span><input type="number" min="1" max="60" name="r" [ngModel]="f().radiusKm" (ngModelChange)="set({ radiusKm: +$event })" /></label><label class="field"><span>{{ i.t('br.pins') }}</span><input name="pins" [ngModel]="f().pins" (ngModelChange)="set({ pins: $event })" placeholder="632001, 632002" /></label></div>
          <div class="row"><button type="button" class="btn quiet" (click)="creating.set(false)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || !ready()">{{ i.t('br.create') }}</button></div></form>
      </of-dialog>
      <of-dialog style="--w: 760px" [open]="!!placing()" [title]="i.t('br.place') + ' – ' + (placing()?.name ?? '')" (closed)="placing.set(null)">
        <form class="stack" (ngSubmit)="saveArea()"><p class="muted">{{ i.t('br.place_help') }}</p><of-map [at]="f()" [km]="f().radiusKm" (moved)="set($event)" />
          <div class="grid2"><label class="field"><span>{{ i.t('br.radius') }}</span><input type="number" min="1" max="60" step="0.5" name="ar" [ngModel]="f().radiusKm" (ngModelChange)="set({ radiusKm: +$event })" /></label><label class="field"><span>{{ i.t('br.pins') }}</span><textarea name="ap" [ngModel]="f().pins" (ngModelChange)="set({ pins: $event })"></textarea></label></div>
          <div class="row"><button type="button" class="btn quiet" (click)="placing.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || !areaOk()">{{ i.t('common.save') }}</button></div></form>
      </of-dialog>
      <of-dialog [open]="!!billing()" [title]="i.t('br.bill') + ' – ' + (billing()?.name ?? '')" (closed)="billing.set(null)">
        <form class="stack" (ngSubmit)="saveBill()"><p class="muted">{{ i.t('br.bill_help') }}</p><label class="field"><span>{{ i.t('br.legal') }}</span><input name="ln" maxlength="120" [(ngModel)]="legalName" /></label><label class="field"><span>{{ i.t('br.address') }}</span><textarea name="ad" maxlength="300" [(ngModel)]="address"></textarea></label><label class="field"><span>GSTIN</span><input name="gs" maxlength="15" placeholder="33ABCDE1234F1Z5" [ngModel]="gstin()" (ngModelChange)="gstin.set($event.toUpperCase().trim())" /></label>
          <div class="row"><button type="button" class="btn quiet" (click)="billing.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || legalName().trim().length < 2 || address().trim().length < 5 || !gstOk()">{{ i.t('common.save') }}</button></div></form>
      </of-dialog>
      <of-dialog [open]="!!sharing()" [title]="i.t('br.share') + ' – ' + (sharing()?.name ?? '')" (closed)="sharing.set(null)">
        <form class="stack" (ngSubmit)="saveShare()"><label class="field"><span>{{ i.t('br.share') }}</span><select name="sm" [(ngModel)]="shareModel"><option value="COMMISSION_SHARE">{{ i.t('br.of_commission') }}</option><option value="GMV_SHARE">{{ i.t('br.of_sales') }}</option></select></label>
          <div class="grid2"><label class="field"><span>{{ i.t('br.pct') }}</span><input type="number" min="0" max="100" step="0.5" name="sp" [(ngModel)]="sharePct" /></label><label class="field"><span>{{ i.t('br.days') }}</span><input type="number" min="1" max="90" name="sd" [(ngModel)]="dueDays" /></label></div>
          <p class="note">{{ i.t('br.share_note') }}</p><div class="row"><button type="button" class="btn quiet" (click)="sharing.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy()">{{ i.t('common.save') }}</button></div></form>
      </of-dialog>
      <of-dialog [open]="!!paying()" [title]="i.t('br.keys') + ' – ' + (paying()?.name ?? '')" (closed)="paying.set(null)">
        <form class="stack" autocomplete="off" (ngSubmit)="saveKeys()"><p class="muted">{{ i.t('br.keys_help') }}</p>
          <label class="field"><span>Key ID</span><input name="k" placeholder="rzp_live_…" [(ngModel)]="keyId" /></label><label class="field"><span>Key secret</span><input type="password" autocomplete="new-password" name="s" [(ngModel)]="keySecret" /></label><label class="field"><span>Webhook secret</span><input type="password" autocomplete="new-password" name="w" [(ngModel)]="hook" /></label>
          <button class="btn" [disabled]="busy() || !keyId() || keySecret().length < 8 || hook().length < 8">{{ i.t('common.save') }}</button></form>
      </of-dialog>
      <of-dialog [open]="!!asking()" [title]="i.t('br.change') + ' – ' + (asking()?.name ?? '')" (closed)="asking.set(null)">
        <form class="stack" (ngSubmit)="status(asking()!, next(), reason())">
          @for (s of ['LIVE', 'WARNED', 'PAUSED', 'SUSPENDED', 'CLOSED']; track s) { <label class="row opt"><input type="radio" name="st" [value]="s" [(ngModel)]="next" /><span><b>{{ i.t('org.' + s) }}</b><br /><span class="muted">{{ i.t('org.' + s + '_sub') }}</span></span></label> }
          <label class="field"><span>{{ i.t('br.reason') }}</span><input name="why" maxlength="500" [(ngModel)]="reason" /></label>
          <div class="row"><button type="button" class="btn quiet" (click)="asking.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [class.danger]="['SUSPENDED', 'CLOSED'].includes(next())" [disabled]="busy() || reason().trim().length < 3 || next() === asking()?.status">{{ i.t('common.save') }}</button></div></form>
      </of-dialog>
    </div>
  `,
  styles: `.wrapx { flex-wrap: wrap; } .due { display: grid; text-align: right; } .due b { font-size: 20px; } .todo { list-style: none; margin: 0; padding: 0; } .todo li { min-height: 36px; display: flex; align-items: center; gap: 6px; } .todo .done { color: var(--go); } .live { justify-self: start; } .opt input { width: 20px; height: 20px; } .btn { text-decoration: none; } .late { color: var(--bad); font-weight: 600; }`,
})
export class BranchesPage extends Page {
  protected readonly langs = LANGS;
  protected readonly list = signal<Branch[]>([]);
  protected readonly creating = signal(false);
  protected readonly f = signal({ ...EMPTY });
  protected readonly paying = signal<Branch | null>(null);
  protected readonly keyId = signal('');
  protected readonly keySecret = signal('');
  protected readonly hook = signal('');
  protected readonly asking = signal<Branch | null>(null);
  protected readonly next = signal('PAUSED');
  protected readonly reason = signal('');
  private readonly pins = computed(() => this.f().pins.split(/[\s,]+/).filter(Boolean));
  protected readonly ready = computed(() => /^[A-Z]{3,5}$/.test(this.f().code) && this.f().name.trim().length > 1 && (this.f().lang === 'en' || !!this.f().localName.trim()) && this.areaOk());
  protected readonly areaOk = computed(() => this.pins().every((p) => /^\d{6}$/.test(p)) && this.f().radiusKm >= 1 && this.f().radiusKm <= 60);
  protected readonly placing = signal<Branch | null>(null);
  constructor() {
    super();
    void this.act(() => this.load());
  }
  private async load(): Promise<void> {
    this.list.set(await this.office.get<Branch[]>('branches'));
  }
  protected open(): void {
    this.f.set({ ...EMPTY });
    this.creating.set(true);
  }
  protected set(p: Partial<typeof EMPTY>): void {
    this.f.update((f) => ({ ...f, ...p }));
  }
  protected editArea(b: Branch): void {
    this.f.set({ ...EMPTY, ...b.area, pins: b.pincodes.join(', ') });
    this.placing.set(b);
  }
  protected saveArea(): void {
    void this.act(async () => {
      const { lat, lng, radiusKm } = this.f();
      await this.office.send('PUT', `branches/${this.placing()!.id}/area`, { lat, lng, radiusKm, pincodes: this.pins() });
      this.placing.set(null);
      await this.load();
    }, 'common.saved');
  }
  protected create(): void {
    void this.act(async () => {
      const { pins: _, lat, lng, ...f } = this.f();
      await this.office.send('POST', 'branches', { ...f, name: f.name.trim(), localName: f.localName.trim() || f.name.trim(), pincodes: this.pins(), lat, lng });
      this.creating.set(false);
      await Promise.all([this.load(), this.office.load()]);
    }, 'br.created');
  }
  protected saveKeys(): void {
    void this.act(async () => {
      await this.office.send('PUT', `branches/${this.paying()!.id}/payment-account`, { keyId: this.keyId().trim(), keySecret: this.keySecret(), webhookSecret: this.hook() });
      this.paying.set(null);
      for (const s of [this.keyId, this.keySecret, this.hook]) s.set('');
      await this.load();
    }, 'common.saved');
  }
  protected readonly billing = signal<Branch | null>(null);
  protected readonly legalName = signal('');
  protected readonly address = signal('');
  protected readonly gstin = signal('');
  protected readonly gstOk = computed(() => !this.gstin() || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(this.gstin()));
  protected editBill(b: Branch): void {
    this.legalName.set(b.bill.legalName ?? '');
    this.address.set(b.bill.address ?? '');
    this.gstin.set(b.bill.gstin ?? '');
    this.billing.set(b);
  }
  protected saveBill(): void {
    void this.act(async () => {
      await this.office.send('PUT', `branches/${this.billing()!.id}/bill`, { legalName: this.legalName().trim(), address: this.address().trim(), gstin: this.gstin() || undefined });
      this.billing.set(null);
      await this.load();
    }, 'common.saved');
  }
  protected readonly sharing = signal<Branch | null>(null);
  protected readonly shareModel = signal('COMMISSION_SHARE');
  protected readonly sharePct = signal(0);
  protected readonly dueDays = signal(7);
  protected editShare(b: Branch): void {
    this.shareModel.set(b.shareModel);
    this.sharePct.set(b.sharePct);
    this.dueDays.set(b.dueDays);
    this.sharing.set(b);
  }
  protected saveShare(): void {
    void this.act(async () => {
      await this.office.send('PUT', `finance/agreement/${this.sharing()!.id}`, { shareModel: this.shareModel(), sharePct: Number(this.sharePct()), dueDays: Number(this.dueDays()) });
      this.sharing.set(null);
      await this.load();
    }, 'common.saved');
  }
  protected ask(b: Branch): void {
    this.next.set(b.status === 'LIVE' ? 'PAUSED' : 'LIVE');
    this.reason.set('');
    this.asking.set(b);
  }
  protected status(b: Branch, status: string, reason: string): void {
    void this.act(async () => {
      await this.office.send('PUT', `orgs/${b.id}/status`, { status, reason: reason.trim() });
      this.asking.set(null);
      await Promise.all([this.load(), this.office.load()]);
    }, 'common.saved');
  }
}
