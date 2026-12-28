import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { I18n } from './i18n';
import { Voice } from './voice';

/** Messages at the bottom of the screen, errors in the user's language, and the "talk to us" sheet. */
@Injectable({ providedIn: 'root' })
export class Ui {
  private readonly i18n = inject(I18n);
  private readonly voice = inject(Voice);
  readonly message = signal<{ text: string; bad: boolean } | null>(null);
  readonly talkOpen = signal(false);
  constructor() {
    // An error belongs to the screen it happened on.
    inject(Router).events.subscribe((e) => {
      if (e instanceof NavigationStart && this.message()?.bad) this.message.set(null);
    });
  }
  private timer?: ReturnType<typeof setTimeout>;

  show(text: string, bad = false): void {
    clearTimeout(this.timer);
    this.message.set({ text, bad });
    this.voice.prompt(text);
    this.timer = setTimeout(() => this.message.set(null), bad ? 6000 : 3500);
  }

  /** A new attempt clears the previous error. */
  begin(): void {
    if (this.message()?.bad) this.message.set(null);
  }

  errorCode(e: unknown): string {
    if (!(e instanceof HttpErrorResponse)) return 'generic';
    if (e.status === 0 || e.status === 504) return 'network';
    return String(e.error?.code ?? 'generic').toLowerCase();
  }

  error(e: unknown): void {
    const key = `errors.${this.errorCode(e)}`;
    this.show(this.i18n.t(this.i18n.has(key) ? key : 'errors.generic'), true);
  }
}
