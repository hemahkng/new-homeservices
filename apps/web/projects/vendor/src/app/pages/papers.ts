import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent } from '@ionic/angular';
import { Bar, I18n, Icon, prepare, Speak, takePhoto, Ui } from '@hs/web';
import { Api, DocType } from '../core/api';
import { Work } from '../core/work';

const TYPES: DocType[] = ['SELFIE', 'AADHAAR', 'PAN', 'ADDRESS', 'POLICE', 'CERTIFICATE'];
/** Runs out within 30 days, or already has. */
export const needsNew = (expiresOn: string | null) => !!expiresOn && expiresOn <= new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

/** The vendor's papers after approval: what the office has, until when, and a new photo when one runs out. */
@Component({
  imports: [IonContent, FormsModule, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="i.t('papers.title')" back="/tabs/me" />
    <ion-content><div class="wrap">
      @for (p of list(); track p.type) {
        <section class="card stack" [class.no]="p.state === 'again' || p.state === 'soon'">
          <div class="row"><hs-icon [name]="p.state === 'ok' ? 'check' : p.state === 'wait' ? 'clock' : 'camera'" [size]="42" /><div class="grow"><h3>{{ i.t('doc.' + p.type) }}</h3><span class="muted">{{ words(p) }}</span></div><hs-speak [text]="i.t('doc.' + p.type) + '. ' + words(p)" /></div>
          @if (p.d?.status === 'REJECTED') { <p class="note bad">{{ p.d?.rejectReason }}</p> }
          @if (p.state !== 'wait') {
            @if (open() === p.type && p.type === 'AADHAAR') { <label class="field"><span>{{ i.t('doc.last4') }}</span><input name="last4" inputmode="numeric" maxlength="4" [(ngModel)]="last4" /></label> }
            <button type="button" class="btn" [class.light]="p.state === 'ok' || p.state === 'none'" [disabled]="busy() || (open() === p.type && p.type === 'AADHAAR' && last4().length !== 4)" (click)="shoot(p.type)">{{ i.t('doc.take') }}</button>
          }
        </section>
      }
    </div></ion-content>
  `,
  styles: `.card hs-icon { color: var(--brinjal); } .card.no { border: 2px solid var(--bad); }`,
})
export class PapersPage {
  protected readonly i = inject(I18n);
  protected readonly busy = signal(false);
  protected readonly last4 = signal('');
  /** The Aadhaar number's last digits are asked before its photo. */
  protected readonly open = signal<DocType | null>(null);
  private readonly work = inject(Work);
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);
  protected readonly list = computed(() =>
    TYPES.map((type) => {
      const docs = this.work.me()?.documents.filter((x) => x.type === type) ?? [];
      const d = docs.at(-1);
      const state = !d ? 'none' : d.status === 'REJECTED' ? 'again' : d.status === 'PENDING' ? 'wait' : needsNew(d.expiresOn) ? 'soon' : 'ok';
      return { type, d, state };
    }),
  );

  ionViewWillEnter(): void {
    void this.work.loadMe().catch((e) => this.ui.error(e));
  }
  protected words(p: { state: string; d?: { expiresOn: string | null } }): string {
    const until = p.d?.expiresOn ? this.i.date(`${p.d.expiresOn}T06:30:00Z`, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    if (p.state === 'soon' || (p.state === 'ok' && until)) return this.i.t(p.state === 'soon' ? 'papers.send_new' : 'papers.until', { d: until });
    return this.i.t(`papers.${p.state}`);
  }
  protected async shoot(type: DocType): Promise<void> {
    if (type === 'AADHAAR' && this.open() !== type) return void this.open.set(type);
    const photo = await takePhoto(type === 'SELFIE');
    if (!photo || this.busy()) return;
    this.busy.set(true);
    try {
      this.work.me.set(await this.api.document(type, await prepare(photo), type === 'AADHAAR' ? this.last4() : undefined));
      this.open.set(null);
      this.last4.set('');
      this.ui.show(this.i.t('papers.sent'));
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
