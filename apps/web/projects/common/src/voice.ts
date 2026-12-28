import { inject, Injectable, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import type { Lang } from '@hs/shared';
import { Prefs } from './prefs';

/** Speaks and listens in the user's language. Android / iOS use the phone's engines; the website uses the browser's. */
@Injectable({ providedIn: 'root' })
export class Voice {
  private readonly prefs = inject(Prefs);
  private readonly native = Capacitor.isNativePlatform();
  readonly listening = signal(false);
  readonly canListen = this.native || 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window;

  async say(text: string, lang: Lang = this.prefs.lang()): Promise<void> {
    const clean = text.replace(/₹\s?/g, '').trim();
    if (!clean) return;
    const locale = this.prefs.locale(lang);
    try {
      if (this.native) {
        const { TextToSpeech } = await import('@capacitor-community/text-to-speech');
        await TextToSpeech.stop();
        await TextToSpeech.speak({ text: clean, lang: locale, rate: 0.95 });
        return;
      }
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = locale;
      u.rate = 0.95;
      speechSynthesis.speak(u);
    } catch {
      /* no voice for this language on this device: the screen still works */
    }
  }

  /** Speak only in voice-and-picture mode (screen prompts). */
  prompt(text: string): void {
    if (this.prefs.voiceMode()) void this.say(text);
  }

  /** Listen once and return what was said, or null. */
  async listen(): Promise<string | null> {
    if (!this.canListen || this.listening()) return null;
    this.listening.set(true);
    try {
      return this.native ? await this.listenNative() : await this.listenWeb();
    } catch {
      return null;
    } finally {
      this.listening.set(false);
    }
  }

  private async listenNative(): Promise<string | null> {
    const { SpeechRecognition } = await import('@capacitor-community/speech-recognition');
    const perm = await SpeechRecognition.requestPermissions();
    if (perm.speechRecognition !== 'granted') return null;
    const res = await SpeechRecognition.start({ language: this.prefs.locale(), maxResults: 1, partialResults: false, popup: true });
    return res.matches?.[0] ?? null;
  }

  private listenWeb(): Promise<string | null> {
    const w = window as unknown as Record<string, new () => any>;
    const rec = new (w['SpeechRecognition'] ?? w['webkitSpeechRecognition'])();
    rec.lang = this.prefs.locale();
    rec.maxAlternatives = 1;
    return new Promise((resolve) => {
      rec.onresult = (e: any) => resolve(e.results[0][0].transcript as string);
      rec.onerror = () => resolve(null);
      rec.onend = () => resolve(null);
      rec.start();
    });
  }
}
