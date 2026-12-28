import { HttpClient } from '@angular/common/http';
import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { CHAT_PRESETS, ChatSide, Lang } from '@hs/shared';
import { firstValueFrom } from 'rxjs';
import { I18n } from './i18n';
import { Icon } from './icon';
import { Bar } from './parts';
import { API, APP } from './session';
import { Ui } from './ui';
import { Voice } from './voice';

interface Message { id: string; preset: string | null; text: string | null; lang: string; at: string; seen: boolean; mine: boolean }
interface Talk { open: boolean; messages: Message[] }
const POLL_MS = 6000;

/** Customer and vendor write to each other. Ready sentences are read by each side in their own language; anything can be heard. */
@Component({
  imports: [IonContent, FormsModule, Bar, Icon],
  template: `
    <hs-bar [title]="i.t(side === 'CUSTOMER' ? 'chat.to_vendor' : 'chat.to_customer')" [back]="home" />
    <ion-content>
      <div class="wrap talk" aria-live="polite">
        @for (m of talk()?.messages; track m.id) {
          <div class="msg" [class.mine]="m.mine"><p [lang]="m.preset ? null : m.lang">{{ m.preset ? preset(m, true) : m.text }}</p>
            <div class="row"><span class="small">{{ i.date(m.at, { hour: 'numeric', minute: '2-digit' }) }}@if (m.mine && m.seen) { ✓✓ }</span><button type="button" (click)="hear(m)" [attr.aria-label]="i.t('a11y.listen')"><hs-icon name="speaker" [size]="22" /></button></div></div>
        } @empty { @if (talk()) { <p class="muted center">{{ i.t('chat.none') }}</p> } }
        @if (talk() && !talk()!.open) { <p class="note">{{ i.t('chat.closed') }}</p> }
        <span #end></span>
      </div>
    </ion-content>
    @if (talk()?.open) {
      <div class="dock"><div class="low">
        <div class="ready">@for (p of presets; track p) { <button type="button" [disabled]="busy()" (click)="send({ preset: p })">{{ i.t('chat.' + side + '_' + p) }}</button> }</div>
        <form class="row" (ngSubmit)="write()">
          <input name="t" maxlength="300" autocomplete="off" enterkeyhint="send" [placeholder]="i.t('chat.write')" [attr.aria-label]="i.t('chat.write')" [(ngModel)]="text" />
          @if (voice.canListen && !text().trim()) { <button type="button" class="round" [class.live]="voice.listening()" [attr.aria-label]="i.t('chat.speak')" (click)="listen()"><hs-icon name="mic" [size]="24" /></button> }
          @else { <button class="round go" [disabled]="busy() || !text().trim()" [attr.aria-label]="i.t('chat.send')"><hs-icon name="next" [size]="22" /></button> }
        </form></div></div>
    }
  `,
  styles: `
    .talk { align-content: start; } .msg { max-width: 84%; justify-self: start; background: var(--card); border: 1px solid var(--line); border-radius: 4px 18px 18px; padding: 10px 14px 4px; } .msg.mine { justify-self: end; background: var(--brinjal-soft); border-radius: 18px 4px 18px 18px; } .msg p { margin: 0; overflow-wrap: anywhere; } .msg .row { justify-content: space-between; color: var(--muted); }
    .msg button { width: 44px; height: 40px; border: 0; background: none; color: var(--brinjal); display: grid; place-items: center; } .low { display: grid; gap: 10px; } .ready { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 2px; } .ready button { flex: none; min-height: 48px; padding: 8px 14px; border-radius: 24px; border: 1px solid var(--brinjal); background: var(--card); color: var(--brinjal); font-weight: 600; }
    input { flex: 1; min-width: 0; min-height: 54px; padding: 8px 16px; border-radius: 27px; border: 1px solid var(--edge); background: #fff; color: var(--ink); font: inherit; } .round { flex: none; width: 54px; height: 54px; border-radius: 50%; border: 0; background: var(--brinjal-soft); color: var(--brinjal); display: grid; place-items: center; } .round.live, .round.go { background: var(--brinjal); color: #fff; } .round:disabled { opacity: 0.5; }
  `,
})
export class ChatPage {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(Voice);
  protected readonly side: ChatSide = inject(APP).kind === 'vendor' ? 'VENDOR' : 'CUSTOMER';
  protected readonly presets = CHAT_PRESETS[this.side];
  protected readonly talk = signal<Talk | null>(null);
  protected readonly text = signal('');
  protected readonly busy = signal(false);
  private readonly id = inject(ActivatedRoute).snapshot.params['id'] as string;
  protected readonly home = `/${this.side === 'VENDOR' ? 'job' : 'order'}/${this.id}`;
  private readonly url = `${API}/${this.side === 'VENDOR' ? 'vendor/jobs' : 'orders'}/${this.id}/messages`;
  private readonly count = computed(() => this.talk()?.messages.length ?? 0);
  private readonly end = viewChild<ElementRef<HTMLElement>>('end');
  private readonly http = inject(HttpClient);
  private readonly ui = inject(Ui);
  private timer?: ReturnType<typeof setInterval>;

  ionViewWillEnter(): void {
    void this.load().catch((e) => this.ui.error(e));
    this.timer = setInterval(() => !document.hidden && !this.busy() && void this.load().catch(() => undefined), POLL_MS);
  }
  ionViewWillLeave(): void {
    clearInterval(this.timer);
  }

  private async load(): Promise<void> {
    this.take(await firstValueFrom(this.http.get<Talk>(this.url)));
  }
  private take(t: Talk): void {
    const first = !this.talk();
    const before = this.count();
    this.talk.set(t);
    if (t.messages.length === before) return;
    setTimeout(() => this.end()?.nativeElement.scrollIntoView({ behavior: first ? 'instant' : 'smooth' }), 60);
    const last = t.messages.at(-1)!;
    if (!first && !last.mine) this.voice.prompt(this.preset(last) ?? last.text!); // read aloud for people who do not read
  }

  /** A ready sentence in the reader's language. */
  protected preset(m: Message, safe = false): string | null {
    if (!m.preset) return null;
    const side = m.mine ? this.side : this.side === 'VENDOR' ? 'CUSTOMER' : 'VENDOR';
    const key = `chat.${side}_${m.preset}`;
    return this.i.has(key) || !safe ? this.i.t(key) : m.preset;
  }
  protected hear(m: Message): void {
    void (m.preset ? this.voice.say(this.preset(m)!) : this.voice.say(m.text!, m.lang as Lang));
  }
  protected async listen(): Promise<void> {
    const said = await this.voice.listen();
    if (said) this.text.set(said.slice(0, 300)); // they see or hear it before it goes out
  }
  protected write(): void {
    const text = this.text().trim();
    if (text) void this.send({ text }).then((ok) => ok && this.text.set(''));
  }
  protected async send(body: { preset?: string; text?: string }): Promise<boolean> {
    if (this.busy()) return false;
    this.ui.begin();
    this.busy.set(true);
    try {
      this.take(await firstValueFrom(this.http.post<Talk>(this.url, body)));
      return true;
    } catch (e) {
      this.ui.error(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
