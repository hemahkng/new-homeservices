import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Page } from '../core/page';
import { Dialog, Photo } from '../shared/bits';

interface Vendor {
  membershipId: string; orgId: string; name: string | null; mobile: string; kycStatus: string; type: string; aadhaarLast4: string | null; radiusKm: number;
  skills: { serviceId: string; code: string; approved: boolean }[]; documents: { id: string; type: string; status: string; rejectReason: string | null; expiresOn: string | null }[]; payout: { kind: string; holder: string; hint: string } | null;
}

interface VendorRecord {
  status: string; rating: number; ratingCount: number;
  ratings: { orderId: string; orderNo: string; stars: number; tags: string[]; comment: string | null }[];
  complaints: { id: string; orderId: string; orderNo: string; kind: string; status: string }[];
}

/** Papers side by side with what the vendor typed, and one decision. */
@Component({
  imports: [FormsModule, RouterLink, Dialog, Photo],
  template: `
    <div class="page"><a routerLink="/vendors" class="back">← {{ i.t('menu.vendors') }}</a>
      @if (v(); as v) {
        <div class="head"><h1>{{ v.name }} <span class="pill" [class.wait]="v.kycStatus === 'SUBMITTED'" [class.go]="v.kycStatus === 'APPROVED'">{{ i.t('kyc.' + v.kycStatus) }}</span> @if (r()?.status === 'BLOCKED') { <span class="pill bad">{{ i.t('vendor.stopped') }}</span> }</h1>
          @if (may() && r(); as r) { @if (r.status === 'ACTIVE') { <button type="button" class="btn danger" (click)="stopping.set(true)">{{ i.t('vendor.stop') }}</button> } @else if (r.status === 'BLOCKED') { <button type="button" class="btn" (click)="stopping.set(true)">{{ i.t('vendor.allow') }}</button> } }</div>
        <div class="grid2">
          <section class="card stack"><h2>{{ i.t('vendor.about') }}</h2><span class="mono">{{ v.mobile }}</span><span>{{ i.t('vendor.radius', { n: v.radiusKm }) }}</span><span>{{ i.t('doc.AADHAAR') }}: XXXX XXXX {{ v.aadhaarLast4 ?? '—' }}</span>@if (v.payout; as p) { <span>{{ p.kind }}: {{ p.hint }} ({{ p.holder }})</span> }</section>
          <section class="card stack"><h2>{{ i.t('vendor.skills') }}</h2>@for (s of v.skills; track s.serviceId) { <span>{{ skill(s) }} @if (!s.approved) { <span class="pill wait">{{ i.t('vendor.waiting') }}</span> }</span> }</section>
        </div>
        @if (r(); as r) { @if (r.ratingCount || r.complaints.length) {
          <div class="grid2"><section class="card stack"><h2>{{ i.t('vendor.rating') }}: ★ {{ r.rating.toFixed(1) }} <span class="muted">({{ r.ratingCount }})</span></h2>
              @for (x of r.ratings; track x.orderId) { <span><b>{{ '★'.repeat(x.stars) }}</b> @for (t of x.tags; track t) { <span class="pill">{{ i.t('rate.' + t) }}</span> } {{ x.comment }} <a class="small" [routerLink]="['/orders', x.orderId]">{{ x.orderNo }}</a></span> }</section>
            <section class="card stack"><h2>{{ i.t('menu.complaints') }}</h2>@for (c of r.complaints; track c.id) { <span><b>{{ i.t('wrong.' + c.kind) }}</b> <span class="pill" [class.wait]="c.status !== 'RESOLVED'">{{ i.t(c.status === 'RESOLVED' ? 'cmp.done' : 'cmp.working') }}</span> <a class="small" [routerLink]="['/orders', c.orderId]">{{ c.orderNo }}</a></span> } @empty { <span class="muted">{{ i.t('cmp.none') }}</span> }</section></div>
        } }
        <of-dialog [open]="stopping()" [title]="i.t(r()?.status === 'ACTIVE' ? 'vendor.stop' : 'vendor.allow')" (closed)="stopping.set(false)">
          <form class="stack" (ngSubmit)="setActive()"><p class="muted">{{ i.t(r()?.status === 'ACTIVE' ? 'vendor.stop_sub' : 'vendor.allow_sub') }}</p><label class="field"><span>{{ i.t('common.reason') }}</span><input name="sr" maxlength="300" [(ngModel)]="reason" /></label>
            <div class="row"><button type="button" class="btn quiet" (click)="stopping.set(false)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [class.danger]="r()?.status === 'ACTIVE'" [disabled]="busy() || reason().trim().length < 3">{{ i.t(r()?.status === 'ACTIVE' ? 'vendor.stop' : 'vendor.allow') }}</button></div></form>
        </of-dialog>
        @if (v.type === 'GUEST') { <p class="note">{{ i.t('mv.guest_sub') }}</p> }
        @if (may() && v.type === 'HOME') {
          <section class="stack"><h2>{{ i.t('vendor.papers') }}</h2>
            <div class="docs">@for (d of v.documents; track d.id) {
              <div class="card stack" [class.bad]="bad().includes(d.id)"><b>{{ i.t('doc.' + d.type) }}</b><of-photo [path]="'vendor-documents/' + d.id + '/file'" [alt]="i.t('doc.' + d.type)" />
                <span class="pill" [class.go]="d.status === 'APPROVED'" [class.bad]="d.status === 'REJECTED'" [class.wait]="d.status === 'PENDING'">{{ i.t('kyc.d_' + d.status) }}</span>@if (d.rejectReason) { <span class="muted">{{ d.rejectReason }}</span> }
                @if (d.status === 'APPROVED' && d.type !== 'SELFIE') { <label class="field"><span>{{ i.t('pap.date') }}</span><input type="date" [name]="d.id" [disabled]="busy()" [ngModel]="d.expiresOn" [ngModelOptions]="{ updateOn: 'blur' }" (ngModelChange)="expiry(d.id, $event)" /></label> }
                @if (v.kycStatus === 'SUBMITTED' || d.status === 'PENDING') { <label class="row"><input type="checkbox" [ngModel]="bad().includes(d.id)" (ngModelChange)="toggle(d.id)" />{{ i.t('vendor.not_ok') }}</label> }</div>
            } @empty { <p class="muted">{{ i.t('vendor.no_papers') }}</p> }</div></section>
          @if (v.kycStatus === 'SUBMITTED' || newSkills() || newPapers()) {
            <section class="card stack">
              @if (bad().length) { <label class="field"><span>{{ i.t('vendor.tell') }}</span><textarea maxlength="300" [(ngModel)]="reason"></textarea></label><button type="button" class="btn danger" [disabled]="busy() || reason().trim().length < 3" (click)="decide(false)">{{ i.t('vendor.send_back', { n: bad().length }) }}</button> }
              @else { <p class="muted">{{ i.t(v.kycStatus === 'SUBMITTED' ? 'vendor.check' : newPapers() ? 'pap.check' : 'vendor.check_skills') }}</p><button type="button" class="btn" [disabled]="busy()" (click)="decide(true)">{{ i.t('vendor.approve') }}</button> }
            </section>
          }
        }
      }
    </div>
  `,
  styles: `a { color: var(--brinjal); } .back { color: var(--brinjal); font-weight: 600; text-decoration: none; } .docs { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 14px; } .card.bad { border: 2px solid var(--bad); } .docs input[type=checkbox] { width: 20px; height: 20px; } .pill, .btn { justify-self: start; } .stack { align-content: start; }`,
})
export class VendorPage extends Page {
  protected readonly v = signal<Vendor | null>(null);
  protected readonly r = signal<VendorRecord | null>(null);
  protected readonly stopping = signal(false);
  protected readonly bad = signal<string[]>([]);
  protected readonly reason = signal('');
  protected readonly names = signal<Record<string, string>>({});
  protected readonly may = computed(() => this.office.can('vendor.kyc.approve', this.v()?.orgId));
  protected readonly newSkills = computed(() => this.v()?.kycStatus === 'APPROVED' && this.v()!.skills.some((s) => !s.approved));
  protected readonly newPapers = computed(() => this.v()?.kycStatus === 'APPROVED' && this.v()!.documents.some((d) => d.status === 'PENDING'));
  private readonly id = inject(ActivatedRoute).snapshot.params['id'] as string;
  constructor() {
    super();
    void this.act(async () => {
      const v = await this.office.get<Vendor>(`vendors/${this.id}`);
      this.v.set(v);
      this.r.set(await this.office.get<VendorRecord>(`vendors/${this.id}/record`));
      const tree = await this.office.open<any[]>('catalog/tree', { orgId: v.orgId, lang: 'en' });
      this.names.set(Object.fromEntries(tree.flatMap((c) => c.subcategories.flatMap((s: any) => s.services.map((x: any) => [x.id, x.name])))));
    });
  }
  protected skill(s: { serviceId: string; code: string }): string {
    return this.names()[s.serviceId] ?? s.code;
  }
  protected async setActive(): Promise<void> {
    let left = 0;
    const active = this.r()!.status !== 'ACTIVE';
    const ok = await this.act(async () => {
      left = (await this.office.send<{ openJobs: number }>('POST', `vendors/${this.id}/active`, { active, reason: this.reason().trim() })).openJobs;
      this.stopping.set(false);
      this.reason.set('');
      this.r.set(await this.office.get<VendorRecord>(`vendors/${this.id}/record`));
    });
    if (ok) this.ui.show(!active && left ? this.i.t('vendor.left_jobs', { n: left }) : this.i.t('common.saved'));
  }
  protected expiry(id: string, day: string): void {
    void this.act(async () => {
      await this.office.send('PUT', `vendor-documents/${id}/expiry`, { expiresOn: day || undefined });
      this.v.set(await this.office.get<Vendor>(`vendors/${this.id}`));
    }, 'common.saved');
  }
  protected toggle(id: string): void {
    this.bad.update((b) => (b.includes(id) ? b.filter((x) => x !== id) : [...b, id]));
  }
  protected decide(approve: boolean): void {
    void this.act(async () => {
      this.v.set(await this.office.send<Vendor>('POST', `vendors/${this.id}/decision`, approve ? { approve } : { approve, reason: this.reason().trim(), rejectDocumentIds: this.bad() }));
      this.bad.set([]);
      this.reason.set('');
    }, approve ? 'vendor.approved' : 'vendor.sent_back');
  }
}
