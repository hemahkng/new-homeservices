import { DestroyRef, Directive, inject, signal, untracked } from '@angular/core';
import { I18n, Ui } from '@hs/web';
import { Office } from './office';

/** What every office page shares: one action at a time, errors in words, optional quiet refresh. */
@Directive()
export abstract class Page {
  protected readonly i = inject(I18n);
  protected readonly ui = inject(Ui);
  protected readonly office = inject(Office);
  protected readonly busy = signal(false);
  private readonly destroy = inject(DestroyRef);

  /** Runs an action; returns true when it worked. */
  protected async act(fn: () => Promise<unknown>, done?: string): Promise<boolean> {
    // Untracked: an effect that starts an action must not run again when `busy` changes.
    if (untracked(this.busy)) return false;
    untracked(() => this.ui.begin());
    this.busy.set(true);
    try {
      await untracked(fn);
      if (done) this.ui.show(this.i.t(done));
      return true;
    } catch (e) {
      this.ui.error(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** Loads now and again every few seconds while the tab is in front. */
  protected every(ms: number, load: () => Promise<unknown>): void {
    void load().catch((e) => this.ui.error(e));
    const t = setInterval(() => !document.hidden && !this.busy() && void load().catch(() => undefined), ms);
    this.destroy.onDestroy(() => clearInterval(t));
  }

  /** ₹ typed by a person → paise. */
  protected paise(rupees: number | string | null): number {
    return Math.round(Number(rupees ?? 0) * 100);
  }
  protected when(v: string): string {
    return this.i.date(v, { weekday: 'short', day: 'numeric', month: 'short' });
  }
  protected time(v: string): string {
    return this.i.date(v, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }
}
