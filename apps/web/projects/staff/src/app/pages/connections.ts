import { Component, signal } from '@angular/core';
import { Page } from '../core/page';

interface Problem { text: string; at: string }
interface Status {
  publicUrl: string | null;
  sms: { ready: boolean; missing: string[] };
  push: { ready: boolean };
  calls: { ready: boolean; webhook: boolean };
  payments: { live: boolean; accounts: { orgId: string; org: string; live: boolean; webhook: string | null }[] };
  problems: Record<'MSG91' | 'FCM' | 'EXOTEL' | 'RAZORPAY', Problem | null>;
}
type What = 'sms' | 'push' | 'call' | 'payments';

/** Which outside services work, what went wrong last, and a real try of each one. Keys are never shown or typed here. */
@Component({
  template: `
    <div class="page"><h1>{{ i.t('menu.connections') }}</h1><p class="muted">{{ i.t('con.intro') }}</p>
      @if (s(); as s) {
        @if (!s.publicUrl) { <p class="note">{{ i.t('con.no_url') }}</p> }
        @for (c of cards(s); track c.what) {
          <section class="card stack"><div class="row wrapx"><div class="grow"><h2>{{ i.t('con.' + c.what) }} <span class="muted name">{{ c.name }}</span></h2><p class="muted">{{ i.t('con.' + c.what + '_sub') }}</p></div>
              <span class="pill" [class.go]="c.ready" [class.wait]="!c.ready">{{ i.t(c.ready ? 'con.on' : c.what === 'payments' ? 'con.test_mode' : 'con.off') }}</span>
              @if (c.ready && c.what !== 'payments') { <button type="button" class="btn light" [disabled]="busy()" (click)="test(c.what)">{{ i.t('con.try_' + c.what) }}</button> }</div>
            @if (c.what === 'sms' && c.ready && s.sms.missing.length) { <p class="note">{{ i.t('con.missing') }} {{ s.sms.missing.join(', ') }}</p> }
            @if (c.what === 'call' && c.ready && !s.calls.webhook) { <p class="note">{{ i.t('con.no_hook') }}</p> }
            @if (c.problem; as p) { <p class="bad"><b>{{ i.t('con.last') }}</b> {{ time(p.at) }}<br /><span lang="en">{{ p.text }}</span></p> }
            @if (said()[c.what]; as r) { <p [class]="r.ok ? 'good' : 'bad'" role="status">{{ i.t(r.ok ? 'con.ok_' + c.what : 'con.failed') }} <span lang="en">{{ r.said }}</span></p> }
            @if (c.what === 'payments') {
              @for (a of s.payments.accounts; track a.orgId) {
                <div class="row wrapx acc"><div class="grow"><b>{{ a.org }}</b> <span class="pill" [class.go]="a.live">{{ i.t(a.live ? 'con.live_key' : 'con.test_key') }}</span>@if (a.webhook) { <br /><span class="muted small">{{ i.t('con.webhook') }}</span> <code>{{ a.webhook }}</code> }</div>
                  @if (s.payments.live) { <button type="button" class="btn light" [disabled]="busy()" (click)="test('payments', a.orgId)">{{ i.t('con.try_payments') }}</button> }</div>
              } @empty { <p class="muted">{{ i.t('con.no_accounts') }}</p> }
            }
          </section>
        }
      }
    </div>
  `,
  styles: `.page { max-width: 900px; } .name { font-size: 15px; font-weight: 500; } .wrapx { flex-wrap: wrap; } .acc { border-top: 1px solid var(--line); padding-top: 12px; } code { overflow-wrap: anywhere; user-select: all; font-size: 13px; } .bad, .good { padding: 10px 14px; border-radius: 8px; background: var(--bad-soft); color: var(--bad); overflow-wrap: anywhere; } .good { background: var(--go-soft); color: var(--go); }`,
})
export class ConnectionsPage extends Page {
  protected readonly s = signal<Status | null>(null);
  protected readonly said = signal<Partial<Record<What, { ok: boolean; said: string | null }>>>({});
  constructor() {
    super();
    this.every(30000, () => this.load());
  }
  private async load(): Promise<void> {
    this.s.set(await this.office.get<Status>('connections'));
  }
  protected cards(s: Status): { what: What; name: string; ready: boolean; problem: Problem | null }[] {
    return [
      { what: 'sms', name: 'MSG91', ready: s.sms.ready, problem: s.problems.MSG91 },
      { what: 'push', name: 'Firebase', ready: s.push.ready, problem: s.problems.FCM },
      { what: 'call', name: 'Exotel', ready: s.calls.ready, problem: s.problems.EXOTEL },
      { what: 'payments', name: 'Razorpay', ready: s.payments.live, problem: s.problems.RAZORPAY },
    ];
  }
  protected test(what: What, orgId?: string): void {
    void this.act(async () => {
      const r = await this.office.send<{ ok: boolean; said: string | null }>('POST', 'connections/test', { what, orgId });
      this.said.update((v) => ({ ...v, [what]: r }));
      await this.load();
    });
  }
}
