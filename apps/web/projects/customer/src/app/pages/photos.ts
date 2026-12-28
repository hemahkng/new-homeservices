import { Component, inject, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, NavController } from '@ionic/angular';
import { Bar, I18n, Icon, Prefs, prepare, Speak, takePhoto, Ui, Voice } from '@hs/web';
import { Api } from '../core/api';

/** For people who cannot name the problem: photograph it, say a few words if they like, and we call back. */
@Component({
  imports: [IonContent, FormsModule, Bar, Icon, Speak],
  template: `
    <hs-bar [title]="i.t('photos.title')" back="/tabs/home" />
    <ion-content>
      <div class="wrap">
        @if (!done()) {
          <div class="row"><h1 class="grow">{{ i.t('photos.show') }}</h1><hs-speak [text]="i.t('photos.show') + '. ' + i.t('photos.then')" /></div>
          <div class="pics">
            @for (p of pics(); track p.url) { <div class="pic"><img [src]="p.url" [alt]="i.t('photos.title') + ' ' + ($index + 1)" />@if (!p.sent) { <button type="button" [attr.aria-label]="i.t('photos.remove')" [disabled]="busy()" (click)="drop(p)">✕</button> }</div> }
            @if (pics().length < 4 && !lead) { <button type="button" class="add" [disabled]="busy()" (click)="shoot()"><hs-icon name="camera" [size]="40" /><b>{{ i.t(pics().length ? 'photos.more' : 'doc.take') }}</b></button> }
          </div>
          <label class="field"><span>{{ i.t('photos.text') }}</span><span class="say"><textarea name="t" rows="3" maxlength="500" [(ngModel)]="text" [disabled]="!!lead"></textarea>
            @if (voice.canListen) { <button type="button" class="mic" [class.live]="voice.listening()" [attr.aria-label]="i.t('home.speak')" (click)="listen()"><hs-icon name="mic" [size]="24" /></button> }</span></label>
          <p class="muted">{{ i.t('photos.then') }}</p>
        } @else {
          <div class="center stack"><span class="yes"><hs-icon name="check" [size]="40" /></span><h1>{{ i.t('talk.done') }}</h1><p class="muted">{{ i.t('talk.done_body') }}</p><button type="button" class="btn block" (click)="home()">{{ i.t('common.close') }}</button></div>
        }
      </div>
    </ion-content>
    @if (!done()) { <div class="dock"><div><button type="button" class="btn sun block" [disabled]="busy() || !pics().length" (click)="send()">{{ i.t('photos.send') }}</button></div></div> }
  `,
  styles: `
    .pics { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .pic { position: relative; } .pic img { display: block; width: 100%; height: 150px; object-fit: cover; border-radius: var(--radius); } .pic button { position: absolute; top: 6px; right: 6px; width: 46px; height: 46px; border: 0; border-radius: 50%; background: rgb(28 32 51 / 0.8); color: #fff; font-size: 18px; }
    .add { min-height: 150px; border: 2px dashed var(--brinjal); border-radius: var(--radius); background: var(--brinjal-soft); color: var(--brinjal); display: grid; place-content: center; justify-items: center; gap: 6px; }
    .say { display: flex; gap: 8px; align-items: flex-start; } .say textarea { flex: 1; min-width: 0; min-height: 92px; padding: 10px 12px; border: 1px solid var(--edge); border-radius: 12px; font: inherit; font-weight: 400; background: #fff; color: var(--ink); } .mic { flex: none; width: 58px; height: 58px; border: 0; border-radius: 12px; background: var(--brinjal-soft); color: var(--brinjal); display: grid; place-items: center; } .mic.live { background: var(--go); color: #fff; } .yes { color: var(--go); }
  `,
})
export class PhotosPage implements OnDestroy {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(Voice);
  protected readonly pics = signal<{ url: string; data: Blob; sent: boolean }[]>([]);
  protected readonly text = signal('');
  protected readonly busy = signal(false);
  protected readonly done = signal(false);
  /** Set once the office has the request; sending again after a lost connection continues with the photos that are left. */
  protected lead: string | null = null;
  private readonly api = inject(Api);
  private readonly prefs = inject(Prefs);
  private readonly ui = inject(Ui);
  private readonly nav = inject(NavController);

  ionViewDidEnter(): void {
    this.voice.prompt(this.i.t('photos.show'));
  }
  ngOnDestroy(): void {
    for (const p of this.pics()) URL.revokeObjectURL(p.url);
  }

  protected async shoot(): Promise<void> {
    const photo = await takePhoto();
    if (!photo) return;
    try {
      const data = await prepare(photo);
      this.pics.update((l) => [...l, { url: URL.createObjectURL(data), data, sent: false }]);
    } catch {
      this.ui.show(this.i.t('errors.bad_file'), true);
    }
  }
  protected drop(p: { url: string }): void {
    URL.revokeObjectURL(p.url);
    this.pics.update((l) => l.filter((x) => x.url !== p.url));
  }
  protected async listen(): Promise<void> {
    const said = await this.voice.listen();
    if (said) this.text.update((t) => `${t} ${said}`.trim().slice(0, 500));
    else this.ui.show(this.i.t('home.not_heard'));
  }

  protected async send(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const { lat, lng } = this.prefs.area()!;
      this.lead ??= (await this.api.photoRequest({ lat, lng, text: this.text().trim() || undefined, voiceMode: this.prefs.voiceMode() })).leadId;
      for (const p of this.pics().filter((x) => !x.sent)) {
        await this.api.requestPhoto(this.lead, p.data);
        this.pics.update((l) => l.map((x) => (x.url === p.url ? { ...x, sent: true } : x)));
      }
      this.done.set(true);
      this.voice.prompt(this.i.t('talk.done'));
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
  protected home(): void {
    void this.nav.navigateRoot('/tabs/home');
  }
}
