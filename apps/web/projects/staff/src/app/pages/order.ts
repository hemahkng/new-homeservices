import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { skip } from 'rxjs';
import { COMPLAINT_KINDS } from '@hs/shared';
import { openFile } from '@hs/web';
import { Page } from '../core/page';
import { Dialog, Photo, SecretNumber, StatusPill } from '../shared/bits';

interface Item { id: string; name: string; qty: number; unitPricePaise: number; linePaise: number; isExtra: boolean; state: string }
interface Order {
  id: string; orderNo: string; orgId: string; status: string; channel: string; slotStart: string; slotEnd: string; paymentMode: string;
  discountPaise: number; totalPaise: number; paidPaise: number; commissionPaise: number; items: Item[]; kind: 'JOB' | 'REVISIT'; days: number; visitPayPaise: number; canRevisit: boolean; payNowPaise: number;
  stages: { pct: number; amountPaise: number; state: 'PAID' | 'DUE' | 'LATER' }[] | null; related: { id: string; orderNo: string; status: string; how: string }[];
  claim: { status: 'WAITING' | 'DENIED'; method: string; amountPaise: number; at: string } | null; canPayOnline: boolean; canMove: boolean;
  cancelFeePaise: number; fee: { status: 'DUE' | 'PAID' | 'WAIVED'; feePaise: number; duePaise: number } | null; invoices: { id: string; kind: string; number: string; totalPaise: number }[];
  timeline: { status: string; at: string; note: string | null }[];
  address: { line1: string; line2?: string; landmark?: string; area: string; city: string; pincode: string };
  customer: { id: string; name: string | null; mobile: string; lang: string; voiceMode: boolean };
  vendor: { name: string | null; rating: number; mobile: string; membershipId: string } | null;
}
export interface Candidate { membershipId: string; name: string | null; distanceKm: number; rating: number; jobsToday: number; score: number }
interface Change { id: string; status: string; oldTotalPaise: number; newTotalPaise: number | null; reasonCode: string; note: string; requestedBy: string | null; createdAt: string }
export const REASONS = ['PRICE_CORRECTION', 'GOODWILL', 'EXTRA_WORK_AGREED', 'DISPUTE_SETTLEMENT', 'FEE_WAIVER', 'OTHER'];

@Component({
  imports: [FormsModule, RouterLink, StatusPill, Dialog, Photo, SecretNumber],
  template: `
    <div class="page">
      <a routerLink="/orders" class="back">← {{ i.t('menu.orders') }}</a>
      @if (o(); as o) {
        <div class="head"><h1>{{ o.orderNo }} <of-status [status]="o.status" /> @if (o.kind === 'REVISIT') { <span class="pill go">{{ i.t('again.free') }}</span> }</h1>
          @if (canAssign()) { <button type="button" class="btn" (click)="openAssign()">{{ i.t(o.vendor ? 'order.change_vendor' : 'order.assign') }}</button> }
          @if (o.canMove && office.can('order.create', o.orgId)) { <button type="button" class="btn light" (click)="openMove()">{{ i.t('move.do') }}</button> }
          @if (canChange()) { <button type="button" class="btn light" (click)="openAmount()">{{ i.t('order.change_amount') }}</button> }
          @if (o.canRevisit && office.can('complaint.manage', o.orgId) && office.can('order.create', o.orgId)) { <button type="button" class="btn light" (click)="openAgain()">{{ i.t('again.do') }}</button> }
          @if (canComplain()) { <button type="button" class="btn light" (click)="complaining.set(true)">{{ i.t('cmp.new') }}</button> }
          @if (canCancel()) { <button type="button" class="btn danger" (click)="cancelling.set(true)">{{ i.t('order.cancel') }}</button> }
        </div>
        <div class="cols">
          <div class="stack">
            <section class="card stack"><h2>{{ i.t('order.work') }}</h2>
              @for (x of o.items; track x.id) { <div class="row" [class.off]="x.state === 'DECLINED'"><span class="grow">{{ x.name }} × {{ x.qty }} @if (x.isExtra) { <span class="pill">{{ i.t('order.x_' + x.state) }}</span> }</span><span class="num">{{ i.money(x.linePaise) }}</span></div> }
              @if (o.discountPaise) { <div class="row"><span class="grow">{{ i.t('order.discount') }}</span><span class="num">−{{ i.money(o.discountPaise) }}</span></div> }
              <div class="row sum"><b class="grow">{{ i.t('order.total') }}</b><b class="num">{{ i.money(o.totalPaise) }}</b></div>
              <div class="row muted"><span class="grow">{{ i.t('order.paid') }} ({{ i.t('order.' + o.paymentMode) }})</span><span class="num">{{ i.money(o.paidPaise) }}</span></div>
              @if (o.claim; as c) {
                <div class="note stack"><b>{{ i.t(c.status === 'WAITING' ? 'claim.waiting' : 'claim.refused', { p: i.money(c.amountPaise), how: c.method === 'CASH' ? 'cash' : 'UPI' }) }}</b><span class="muted">{{ i.t(c.status === 'WAITING' ? 'claim.waiting_sub' : 'claim.refused_sub') }}</span>
                  @if (c.status === 'WAITING' && office.can('order.create', o.orgId)) { <div class="row"><button type="button" class="btn" [disabled]="busy()" (click)="answering.set(true); why.set('')">{{ i.t('claim.answer') }}</button></div> }</div>
              }
              @if (o.payNowPaise > 0 && o.canPayOnline && office.can('order.create', o.orgId)) { <div class="row muted"><span class="grow">{{ i.t('pay.open', { p: i.money(o.payNowPaise) }) }}</span><button type="button" class="btn light" [disabled]="busy()" (click)="payLink(false)">{{ i.t('pay.copy') }}</button><button type="button" class="btn light" [disabled]="busy()" (click)="payLink(true)">{{ i.t('pay.sms') }}</button></div> }
              @if (office.can('finance.view', o.orgId) && o.status !== 'CANCELLED' && o.status !== 'NO_SHOW') { <div class="row muted"><span class="grow">{{ i.t('today.commission') }}</span><span class="num">{{ i.money(o.commissionPaise) }}</span></div> }
              @if (o.visitPayPaise) { <div class="row muted"><span class="grow">{{ i.t('again.we_pay') }}</span><span class="num">{{ i.money(o.visitPayPaise) }}</span></div> }
              @for (s of o.stages ?? []; track $index; let n = $index, last = $last) { <div class="row" [class.sum]="n === 0"><span class="grow">{{ i.t(n === 0 ? 'stage.first' : last ? 'stage.last' : 'stage.mid') }} <span class="muted">{{ s.pct }}%</span></span><span class="pill" [class.go]="s.state === 'PAID'" [class.bad]="s.state === 'DUE'">{{ i.t('stage.' + s.state) }}</span><span class="num">{{ i.money(s.amountPaise) }}</span></div> }
              @if (o.fee; as f) {
                <div class="row sum"><b class="grow">{{ i.t(o.status === 'NO_SHOW' ? 'fee.visit' : 'fee.cancel') }}</b><span class="pill" [class.bad]="f.status === 'DUE'" [class.go]="f.status === 'PAID'">{{ i.t('fee.' + f.status) }}</span><b class="num">{{ i.money(f.feePaise) }}</b></div>
                @if (f.status !== 'WAIVED' && office.can('order.override', o.orgId)) { <button type="button" class="btn quiet self" (click)="waiving.set(true)">{{ i.t('fee.waive') }}</button> }
              }
            </section>
            @if (o.invoices.length) { <section class="card stack"><h2>{{ i.t('order.bills') }}</h2>@for (b of o.invoices; track b.id) { <div class="row"><span class="grow">{{ i.t('bill.' + b.kind) }} <span class="muted">{{ b.number }}</span></span><span class="num">{{ i.money(b.totalPaise) }}</span><button type="button" class="btn quiet" [disabled]="busy()" (click)="bill(b)">PDF</button></div> }</section> }
            @if (changes().length) {
              <section class="card stack"><h2>{{ i.t('order.changes') }}</h2>
                @for (c of changes(); track c.id) { <div class="chg"><div class="row"><b class="grow num">{{ i.money(c.oldTotalPaise) }} → {{ c.newTotalPaise !== null ? i.money(c.newTotalPaise) : '—' }}</b><span class="pill" [class.wait]="c.status === 'PENDING_APPROVAL'" [class.bad]="c.status === 'REJECTED'" [class.go]="c.status === 'APPLIED'">{{ i.t('ov.' + c.status) }}</span></div><span class="muted">{{ i.t('why.' + c.reasonCode) }}: {{ c.note }} · {{ c.requestedBy }}, {{ time(c.createdAt) }}</span></div> }
              </section>
            }
            @if (photos().length) {
              <section class="card stack"><h2>{{ i.t('order.photos') }}</h2><div class="pics">
                @for (p of photos(); track p.id) { <figure><of-photo [path]="'order-photos/' + p.id + '/file'" [alt]="i.t('order.' + p.kind)" /><figcaption><b>{{ i.t('order.' + p.kind) }}</b><br /><span class="muted small">{{ time(p.takenAt) }} · {{ i.t('order.from_house', { m: p.metersFromAddress }) }}</span></figcaption></figure> }
              </div></section>
            }
          </div>
          <div class="stack">
            <section class="card stack"><h2>{{ i.t('orders.customer') }}</h2><b>{{ o.customer.name ?? '—' }}</b>
              <of-number [masked]="o.customer.mobile" [allowed]="office.can('pii.view', o.orgId)" [reveal]="revealCustomer" />
              @if (office.me()?.calls) { <button type="button" class="btn light left" [disabled]="busy()" (click)="call('CUSTOMER')">{{ i.t('call.now') }}</button> }
              <span class="muted">{{ i.t('lang.' + o.customer.lang) }}@if (o.customer.voiceMode) { · {{ i.t('order.cannot_read') }} }</span>
              <span>{{ o.address.line1 }}, {{ o.address.area }}, {{ o.address.city }} – {{ o.address.pincode }}@if (o.address.landmark) { <br />{{ o.address.landmark }} }</span>
              <span><b>{{ when(o.slotStart) }}</b>, {{ i.slot(o.slotStart, o.slotEnd) }}@if (o.days) { · {{ i.t('order.days', { n: o.days }) }} }</span><span class="muted">{{ i.t('order.via') }} {{ i.t('ch.' + o.channel) }}</span></section>
            <section class="card stack"><h2>{{ i.t('orders.vendor') }}</h2>
              @if (o.vendor; as v) { <b><a [routerLink]="['/vendors', v.membershipId]">{{ v.name }}</a></b><span class="muted">@if (v.rating) { ★ {{ v.rating.toFixed(1) }} · } {{ v.mobile }}</span>@if (office.me()?.calls) { <button type="button" class="btn light left" [disabled]="busy()" (click)="call('VENDOR')">{{ i.t('call.now') }}</button> } } @else { <p class="muted">{{ i.t('order.no_vendor') }}</p> }</section>
            @if (o.related.length) { <section class="card stack"><h2>{{ i.t('rel.title') }}</h2>@for (r of o.related; track r.id) { <span><a [routerLink]="['/orders', r.id]">{{ r.orderNo }}</a> {{ i.t('rel.' + r.how) }} <of-status [status]="r.status" /></span> }</section> }
            @if (chat().length) { <section class="card stack"><h2>{{ i.t('chat.list') }}</h2>@for (m of chat(); track m.id) { <div><span class="muted small">{{ i.t('call.' + m.side) }} · {{ time(m.at) }}</span><br />{{ m.preset ? i.t('chat.' + m.side + '_' + m.preset) : m.text }}</div> }</section> }
            @if (calls().length) { <section class="card stack"><h2>{{ i.t('call.list') }}</h2>@for (c of calls(); track c.id) { <div class="row"><span class="grow"><b>{{ i.t('call.' + c.byKind) }} → {{ i.t('call.' + c.toKind) }}</b><br /><span class="muted small">{{ c.by }} · {{ time(c.at) }}</span></span><span class="pill" [class.go]="c.status === 'COMPLETED'" [class.bad]="c.status === 'FAILED'">{{ i.t('call.' + c.status) }}@if (c.seconds) { {{ length(c.seconds) }} }</span></div> }</section> }
            <section class="card"><h2>{{ i.t('order.history') }}</h2><ol>@for (t of o.timeline; track $index) { <li><b>{{ i.t('status.' + t.status) }}</b> <span class="muted small">{{ time(t.at) }}</span>@if (t.note) { <br /><span class="muted">{{ t.note }}</span> }</li> }</ol></section>
          </div>
        </div>
        <of-dialog [open]="assigning()" [title]="i.t('order.pick_vendor')" (closed)="assigning.set(false)">
          @for (c of cands(); track c.membershipId) { <button type="button" class="cand row" [disabled]="busy()" (click)="assign(c.membershipId)"><span class="grow"><b>{{ c.name }}</b><br /><span class="muted">{{ i.t('order.cand', { km: c.distanceKm, n: c.jobsToday }) }} @if (c.rating) { · ★ {{ c.rating.toFixed(1) }} }</span></span><span class="btn">{{ i.t('order.give') }}</span></button> }
          @empty { <p class="note">{{ i.t(cands() ? 'order.nobody_free' : 'common.loading') }}</p> }
          <button type="button" class="btn quiet" (click)="assigning.set(false)">{{ i.t('common.close') }}</button>
        </of-dialog>
        <of-dialog style="--w: 660px" [open]="changing()" [title]="i.t('order.change_amount')" (closed)="changing.set(false)">
          <form class="stack" (ngSubmit)="saveAmount()">
            @if (!office.can('order.override', o.orgId)) { <p class="note">{{ i.t('order.needs_admin') }}</p> }
            <table class="edit"><thead><tr><th>{{ i.t('order.work') }}</th><th>{{ i.t('order.qty') }}</th><th>{{ i.t('order.each') }}</th><th>{{ i.t('order.remove') }}</th></tr></thead><tbody>
              @for (r of edit(); track r.id; let n = $index) { <tr [class.off]="r.removed"><td>{{ r.name }}</td><td><input type="number" min="1" max="50" [name]="'q' + n" [attr.aria-label]="i.t('order.qty') + ' ' + r.name" [ngModel]="r.qty" (ngModelChange)="patch(n, { qty: +$event })" /></td><td><input type="number" min="0" step="1" [name]="'p' + n" [attr.aria-label]="i.t('order.each') + ' ' + r.name" [ngModel]="r.rupees" (ngModelChange)="patch(n, { rupees: +$event })" /></td><td><input type="checkbox" [name]="'r' + n" [attr.aria-label]="i.t('order.remove') + ' ' + r.name" [ngModel]="r.removed" (ngModelChange)="patch(n, { removed: $event })" /></td></tr> }
            </tbody></table>
            <div class="grid2">
              <label class="field"><span>{{ i.t('order.discount') }} (₹)</span><input type="number" min="0" name="disc" [ngModel]="discount()" (ngModelChange)="discount.set(+$event)" /></label>
              <label class="field"><span>{{ i.t('order.who_pays') }}</span><select name="fund" [(ngModel)]="fundedBy">@for (f of ['ORG', 'VENDOR', 'SHARED']; track f) { <option [value]="f">{{ i.t('fund.' + f) }}</option> }</select></label>
              <label class="field"><span>{{ i.t('common.reason') }}</span><select name="code" [(ngModel)]="reasonCode">@for (r of reasons; track r) { <option [value]="r">{{ i.t('why.' + r) }}</option> }</select></label>
            </div>
            <label class="field"><span>{{ i.t('order.note') }}</span><textarea name="note" maxlength="500" [(ngModel)]="note"></textarea></label>
            <p class="row new"><span class="grow">{{ i.t('order.new_total') }}</span><s class="muted num">{{ i.money(o.totalPaise) }}</s><b class="num">{{ i.money(newTotal()) }}</b></p>
            @if (o.paidPaise > newTotal()) { <p class="muted">{{ i.t('order.refund_due', { p: i.money(o.paidPaise - newTotal()) }) }}</p> }
            <div class="row"><button type="button" class="btn quiet" (click)="changing.set(false)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || note().trim().length < 3 || !diff().length">{{ i.t(office.can('order.override', o.orgId) ? 'common.save' : 'order.ask') }}</button></div>
          </form>
        </of-dialog>
        <of-dialog [open]="again()" [title]="i.t('again.do')" (closed)="again.set(false)">
          <form class="stack" (ngSubmit)="bookAgain()"><p class="muted">{{ i.t('again.sub') }}</p>
            <div class="tabs">@for (d of days; track d) { <button type="button" [class.on]="day() === d" (click)="day.set(d)">{{ when(d + 'T06:30:00Z') }}</button> }</div>
            <label class="field"><span>{{ i.t('book.when') }}</span><select name="ag" [(ngModel)]="at">@for (h of hours; track h) { <option [value]="h">{{ i.slot(moment(h), moment(h + 2)) }}</option> }</select></label>
            @if (o.vendor; as v) { <label class="row pick"><input type="radio" name="who" [value]="true" [ngModel]="same()" (ngModelChange)="same.set(true); payAgain.set(0)" /><span><b>{{ v.name }}</b><br /><span class="muted">{{ i.t('again.same') }}</span></span></label> }
            <label class="row pick"><input type="radio" name="who" [value]="false" [ngModel]="same()" (ngModelChange)="same.set(false); payAgain.set(100)" /><span><b>{{ i.t('again.other') }}</b><br /><span class="muted">{{ i.t('again.other_sub') }}</span></span></label>
            <label class="field"><span>{{ i.t('again.we_pay') }} (₹)</span><input type="number" name="ap" min="0" max="10000" [(ngModel)]="payAgain" /></label>
            <div class="row"><button type="button" class="btn quiet" (click)="again.set(false)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || !at()">{{ i.t('book.do') }}</button></div></form>
        </of-dialog>
        <of-dialog [open]="moving()" [title]="i.t('move.do')" (closed)="moving.set(false)">
          <div class="stack"><p class="muted">{{ i.t('move.pick') }}</p>
            <div class="tabs">@for (d of days; track d) { <button type="button" [class.on]="day() === d" (click)="day.set(d); times()">{{ when(d + 'T06:30:00Z') }}</button> }</div>
            <div class="grid2">@for (s of free(); track s.start) { <button type="button" class="btn light" [disabled]="busy()" (click)="move(s.start)">{{ i.slot(s.start, s.end) }}</button> }</div>
            @if (!busy() && !free().length) { <p class="note">{{ i.t('move.none') }}</p> }
            <button type="button" class="btn quiet" (click)="moving.set(false)">{{ i.t('common.close') }}</button></div>
        </of-dialog>
        <of-dialog [open]="answering()" [title]="i.t('claim.answer')" (closed)="answering.set(false)">
          <form class="stack" (ngSubmit)="answer(true)"><p class="muted">{{ i.t('claim.answer_sub') }}</p><label class="field"><span>{{ i.t('order.note') }}</span><input name="ca" maxlength="300" [(ngModel)]="why" /></label>
            <div class="row"><button type="button" class="btn danger" [disabled]="busy() || why().trim().length < 3" (click)="answer(false)">{{ i.t('claim.not_paid') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || why().trim().length < 3">{{ i.t('claim.paid') }}</button></div></form>
        </of-dialog>
        <of-dialog [open]="waiving()" [title]="i.t('fee.waive')" (closed)="waiving.set(false)">
          <form class="stack" (ngSubmit)="waive()"><p class="muted">{{ i.t('fee.waive_sub') }}</p><label class="field"><span>{{ i.t('common.reason') }}</span><input name="wv" maxlength="300" [(ngModel)]="why" /></label>
            <div class="row"><button type="button" class="btn quiet" (click)="waiving.set(false)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || why().trim().length < 3">{{ i.t('fee.waive') }}</button></div></form>
        </of-dialog>
        <of-dialog [open]="complaining()" [title]="i.t('cmp.new')" (closed)="complaining.set(false)">
          <form class="stack" (ngSubmit)="complain()"><label class="field"><span>{{ i.t('cmp.kind') }}</span><select name="ck" [(ngModel)]="kind">@for (k of kinds; track k) { <option [value]="k">{{ i.t('wrong.' + k) }}</option> }</select></label><label class="field"><span>{{ i.t('order.note') }}</span><textarea name="ct" maxlength="1000" [(ngModel)]="why"></textarea></label>
            <div class="row"><button type="button" class="btn quiet" (click)="complaining.set(false)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy()">{{ i.t('common.save') }}</button></div></form>
        </of-dialog>
        <of-dialog [open]="cancelling()" [title]="i.t('order.cancel_ask')" (closed)="cancelling.set(false)">
          <form class="stack" (ngSubmit)="cancel()"><label class="row"><input type="checkbox" name="byc" [(ngModel)]="byCustomer" />{{ i.t('order.by_customer') }}</label>
            @if (byCustomer() && o.cancelFeePaise) { <p class="note">{{ i.t('order.fee_applies', { p: i.money(o.cancelFeePaise) }) }}</p> }<label class="field"><span>{{ i.t('common.reason') }}</span><input name="why" maxlength="200" [(ngModel)]="why" /></label>
            @if (o.paidPaise > (byCustomer() ? o.cancelFeePaise : 0)) { <p class="note">{{ i.t('order.refund_due', { p: i.money(o.paidPaise - (byCustomer() ? o.cancelFeePaise : 0)) }) }}</p> }
            <div class="row"><button type="button" class="btn quiet" (click)="cancelling.set(false)">{{ i.t('order.keep') }}</button><span class="grow"></span><button class="btn danger" [disabled]="busy() || why().trim().length < 3">{{ i.t('order.cancel') }}</button></div></form>
        </of-dialog>
      }
    </div>
  `,
  styles: `
    .pick { cursor: pointer; } .pick input { width: 20px; height: 20px; }
    .self { justify-self: end; } .left { justify-self: start; } form > .row input[type='checkbox'] { width: 20px; height: 20px; }
     a { color: var(--brinjal); } .back { color: var(--brinjal); font-weight: 600; text-decoration: none; } .cols { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(280px, 1fr); gap: 16px; align-items: start; } @media (max-width: 1000px) { .cols { grid-template-columns: minmax(0, 1fr); } }
    .sum { border-top: 1px solid var(--line); padding-top: 10px; font-size: 17px; } .off { opacity: 0.45; text-decoration: line-through; } .pics { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; } figure { margin: 0; }
    ol { margin: 10px 0 0; padding-left: 18px; display: grid; gap: 8px; } .chg { display: grid; gap: 2px; } .cand { width: 100%; text-align: left; border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; background: #fff; } .cand:hover { background: var(--brinjal-soft); }
    .edit { width: 100%; border-collapse: collapse; } .edit th { text-align: left; font-size: 13px; color: var(--muted); } .edit td { padding: 6px 8px 6px 0; } .edit input[type='number'] { width: 92px; min-height: 40px; padding: 6px 8px; border: 1px solid var(--edge); border-radius: 8px; } .edit input[type='checkbox'] { width: 22px; height: 22px; } .new { font-size: 17px; } .new b { font-size: 24px; }
  `,
})
export class OrderPage extends Page {
  protected readonly reasons = REASONS;
  protected readonly o = signal<Order | null>(null);
  protected readonly photos = signal<{ id: string; kind: string; takenAt: string; metersFromAddress: number }[]>([]);
  protected readonly changes = signal<Change[]>([]);
  protected readonly chat = signal<{ id: string; side: string; preset: string | null; text: string | null; at: string }[]>([]);
  protected readonly calls = signal<{ id: string; by: string | null; byKind: string; toKind: string; status: string; seconds: number | null; at: string }[]>([]);
  protected readonly cands = signal<Candidate[] | null>(null);
  protected readonly assigning = signal(false);
  protected readonly changing = signal(false);
  protected readonly cancelling = signal(false);
  protected readonly why = signal('');
  protected readonly byCustomer = signal(false);
  protected readonly waiving = signal(false);
  /** Free visit under warranty. */
  protected readonly again = signal(false);
  protected readonly days = [0, 1, 2, 3, 4, 5, 6].map((n) => new Date(Date.now() + n * 86400000 + 330 * 60000).toISOString().slice(0, 10));
  protected readonly hours = [8, 10, 12, 14, 16, 18];
  protected readonly day = signal(this.days[1]);
  protected readonly at = signal<number | string>('');
  protected readonly same = signal(true);
  protected readonly payAgain = signal<number | null>(0);
  protected readonly complaining = signal(false);
  protected readonly kinds = COMPLAINT_KINDS;
  protected readonly kind = signal('NOT_FIXED');
  protected readonly canComplain = computed(() => this.o()!.status !== 'PENDING_PAYMENT' && this.office.can('complaint.manage', this.o()!.orgId));
  protected readonly edit = signal<{ id: string; name: string; qty: number; rupees: number; removed: boolean }[]>([]);
  protected readonly discount = signal(0);
  protected readonly fundedBy = signal('ORG');
  protected readonly reasonCode = signal('PRICE_CORRECTION');
  protected readonly note = signal('');
  protected readonly canAssign = computed(() => ['BOOKED', 'ESCALATED', 'ASSIGNED'].includes(this.o()!.status) && this.office.can('order.assign', this.o()!.orgId));
  protected readonly canCancel = computed(() => ['PENDING_PAYMENT', 'BOOKED', 'ESCALATED', 'ASSIGNED', 'ON_THE_WAY'].includes(this.o()!.status) && this.office.can('order.cancel', this.o()!.orgId));
  protected readonly canChange = computed(() => !['CANCELLED', 'NO_SHOW'].includes(this.o()!.status) && (this.office.can('order.override', this.o()!.orgId) || this.office.can('order.override.request', this.o()!.orgId)));
  protected readonly newTotal = computed(() => {
    const sub = this.edit().filter((r) => !r.removed).reduce((s, r) => s + r.qty * this.paise(r.rupees), 0);
    return Math.max(0, sub - this.paise(this.discount()));
  });
  /** Only what really changed is sent. */
  protected readonly diff = computed(() => {
    const o = this.o()!;
    const out: Record<string, unknown>[] = [];
    for (const r of this.edit()) {
      const was = o.items.find((x) => x.id === r.id)!;
      if (r.removed) out.push({ action: 'REMOVE_ITEM', itemId: r.id });
      else {
        if (r.qty !== was.qty) out.push({ action: 'SET_QTY', itemId: r.id, qty: r.qty });
        if (this.paise(r.rupees) !== was.unitPricePaise) out.push({ action: 'SET_PRICE', itemId: r.id, unitPricePaise: this.paise(r.rupees) });
      }
    }
    if (this.paise(this.discount()) !== o.discountPaise) out.push({ action: 'ORDER_DISCOUNT', discountPaise: this.paise(this.discount()) });
    return out;
  });
  protected readonly revealCustomer = async (reason: string): Promise<string> => {
    const o = this.o()!;
    return (await this.office.send<{ value: string }>('POST', 'pii/reveal', { userId: o.customer.id, field: 'mobile', orgId: o.orgId, reason })).value;
  };
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private id = this.route.snapshot.params['id'] as string;

  constructor() {
    super();
    this.every(10000, () => this.load());
    // From one order to a related one the page stays and only the number changes
    this.route.params.pipe(skip(1), takeUntilDestroyed()).subscribe((p) => {
      this.id = p['id'];
      this.photos.set([]);
      void this.load().catch((e) => this.ui.error(e));
    });
  }
  private async load(): Promise<void> {
    const id = this.id;
    const [o, photos, changes, calls, chat] = await Promise.all([this.office.get<Order>(`orders/${this.id}`), this.office.get<any[]>(`orders/${this.id}/photos`), this.office.get<Change[]>('order-overrides', { orderId: this.id }), this.office.get<any[]>(`orders/${this.id}/calls`), this.office.get<ReturnType<typeof this.chat>>(`orders/${this.id}/messages`)]);
    if (id !== this.id) return; // another order was opened meanwhile
    this.calls.set(calls);
    this.chat.set(chat);
    this.o.set(o);
    if (photos.map((x) => x.id).join() !== this.photos().map((x) => x.id).join()) this.photos.set(photos);
    this.changes.set(changes);
  }

  protected call(to: 'CUSTOMER' | 'VENDOR'): void {
    void this.act(async () => {
      await this.office.send('POST', `orders/${this.id}/call`, { to });
      await this.load();
    }, 'call.ringing');
  }
  protected length(s: number): string {
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  protected openAssign(): void {
    this.cands.set(null);
    this.assigning.set(true);
    void this.act(async () => this.cands.set((await this.office.get<Candidate[]>(`orders/${this.id}/candidates`)).filter((c) => c.membershipId !== this.o()!.vendor?.membershipId)));
  }
  protected assign(membershipId: string): void {
    void this.act(async () => {
      await this.office.send('POST', `orders/${this.id}/assign`, { membershipId });
      this.assigning.set(false);
      await this.load();
    }, 'order.assigned');
  }

  protected openAmount(): void {
    const o = this.o()!;
    this.edit.set(o.items.filter((x) => x.state === 'OK').map((x) => ({ id: x.id, name: x.name, qty: x.qty, rupees: x.unitPricePaise / 100, removed: false })));
    this.discount.set(o.discountPaise / 100);
    this.note.set('');
    this.changing.set(true);
  }
  protected patch(n: number, p: Partial<{ qty: number; rupees: number; removed: boolean }>): void {
    this.edit.update((rows) => rows.map((r, k) => (k === n ? { ...r, ...p } : r)));
  }
  protected async saveAmount(): Promise<void> {
    let status = '';
    const ok = await this.act(async () => {
      status = (await this.office.send<{ status: string }>('POST', `orders/${this.id}/overrides`, { changes: this.diff(), reasonCode: this.reasonCode(), note: this.note().trim(), fundedBy: this.fundedBy() })).status;
      this.changing.set(false);
      await this.load();
    });
    if (ok) this.ui.show(this.i.t(status === 'APPLIED' ? 'order.changed' : 'order.asked'));
  }
  protected readonly moving = signal(false);
  protected readonly free = signal<{ start: string; end: string }[]>([]);
  protected openMove(): void {
    this.moving.set(true);
    this.times();
  }
  protected times(): void {
    this.free.set([]);
    void this.act(async () => this.free.set((await this.office.get<{ start: string; end: string; available: boolean }[]>(`orders/${this.id}/slots`, { date: this.day() })).filter((s) => s.available)));
  }
  protected move(slotStart: string): void {
    void this.act(async () => {
      await this.office.send('POST', `orders/${this.id}/reschedule`, { slotStart });
      this.moving.set(false);
      await this.load();
    }, 'move.done');
  }
  protected readonly answering = signal(false);
  /** What the customer told the office on the phone. */
  protected answer(yes: boolean): void {
    void this.act(async () => {
      await this.office.send('POST', `orders/${this.id}/paid-to-vendor`, { yes, reason: this.why().trim() });
      this.answering.set(false);
      await this.load();
    }, 'common.saved');
  }
  protected payLink(send: boolean): void {
    void this.act(async () => {
      const l = await this.office.send<{ url: string }>('POST', `orders/${this.id}/pay-link`, { send });
      if (!send) await navigator.clipboard.writeText(l.url);
    }, send ? 'pay.sent' : 'pay.copied');
  }
  protected bill(b: { id: string; number: string }): void {
    void this.act(async () => openFile(await this.office.invoice(b.id), `${b.number}.pdf`));
  }
  protected moment(hour: number): string {
    return new Date(`${this.day()}T${String(hour).padStart(2, '0')}:00:00+05:30`).toISOString();
  }
  protected openAgain(): void {
    this.same.set(!!this.o()!.vendor);
    this.payAgain.set(this.o()!.vendor ? 0 : 100);
    this.again.set(true);
  }
  protected bookAgain(): void {
    void this.act(async () => {
      const made = await this.office.send<{ id: string }>('POST', `orders/${this.id}/revisit`, { slotStart: this.moment(Number(this.at())), sameVendor: this.same(), payPaise: this.paise(this.payAgain()) });
      this.again.set(false);
      await this.router.navigate(['/orders', made.id]);
    }, 'book.done');
  }
  protected waive(): void {
    void this.act(async () => {
      await this.office.send('POST', `orders/${this.id}/fee/waive`, { reason: this.why().trim() });
      this.waiving.set(false);
      await this.load();
    }, 'common.saved');
  }
  protected complain(): void {
    void this.act(async () => {
      await this.office.send('POST', 'complaints', { orderId: this.id, kind: this.kind(), text: this.why().trim() || undefined });
      this.complaining.set(false);
    }, 'cmp.opened');
  }
  protected cancel(): void {
    void this.act(async () => {
      await this.office.send('POST', `orders/${this.id}/cancel`, { reason: this.why().trim(), byCustomer: this.byCustomer() });
      this.cancelling.set(false);
      await this.load();
    }, 'order.cancelled');
  }
}
