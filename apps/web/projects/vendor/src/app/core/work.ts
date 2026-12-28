import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { I18n, Prefs, Session, Voice } from '@hs/web';
import { Api, Category, Job, Offer, VendorMe } from './api';
import { follow, Place, reportNatively } from './follow';

const OFFER_POLL_MS = 4000;

/**
 * The vendor's working state: who they are, open job offers, today's jobs, and location sharing while travelling.
 * Offers are fetched while the app is open. With the app closed a push message or a recorded call brings the vendor here.
 */
@Injectable({ providedIn: 'root' })
export class Work {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly prefs = inject(Prefs);
  private readonly voice = inject(Voice);
  private readonly i = inject(I18n);

  readonly me = signal<VendorMe | null>(null);
  readonly approved = computed(() => this.me()?.kycStatus === 'APPROVED' && this.me()?.membership?.status === 'ACTIVE');
  readonly online = computed(() => this.me()?.membership?.online ?? false);
  readonly offer = signal<Offer | null>(null);
  readonly secondsLeft = signal(0);
  readonly jobs = signal<Job[] | null>(null);
  readonly catalog = signal<Category[]>([]);
  readonly services = computed(() => this.catalog().flatMap((c) => c.subcategories.flatMap((s) => s.services)));
  /** Prices of a branch the vendor is visiting. */
  private readonly awayCatalog = signal<{ orgId: string; lang: string; list: Category[] } | null>(null);
  /** The job whose customer is watching the vendor come. */
  private readonly travelling = signal<string | null>(null);
  /** Where the vendor is, for the map on their own screen while on the way. */
  readonly at = signal<Place | null>(null);
  private readonly dismissed = new Set<string>();
  private deadline = 0;
  private audio?: AudioContext;

  constructor() {
    effect((cleanup) => {
      if (!this.session.loggedIn() || !this.approved() || !this.online()) return this.offer.set(null);
      const poll = () => void untracked(() => this.checkOffers());
      poll();
      const t = setInterval(poll, OFFER_POLL_MS);
      cleanup(() => clearInterval(t));
    });
    effect((cleanup) => {
      if (!this.offer()) return;
      const t = setInterval(() => {
        this.secondsLeft.set(Math.max(0, Math.ceil((this.deadline - performance.now()) / 1000)));
        if (this.secondsLeft() <= 0) this.closeOffer();
      }, 500);
      cleanup(() => clearInterval(t));
    });
    effect((cleanup) => {
      const id = this.travelling();
      if (!id) return;
      const send = async (p: Place, background: boolean) => {
        this.at.set(p);
        const r = (background ? await reportNatively(`vendor/jobs/${id}/location`, this.session.accessToken, p).catch(() => null) : null) ?? (await this.api.location(id, p).catch(() => null));
        if (r && !r.tracking) this.travelling.set(null);
      };
      cleanup(untracked(() => follow({ title: this.i.t('follow.title'), message: this.i.t('follow.text') }, (p, b) => void send(p, b))));
    });
    effect(() => {
      const org = this.me()?.membership?.orgId;
      const lang = this.prefs.lang();
      if (org) void this.api.catalog(org, lang).then((c) => this.catalog.set(c)).catch(() => undefined);
    });
    effect(() => {
      if (!this.session.loggedIn()) {
        this.me.set(null);
        this.jobs.set(null);
        this.travelling.set(null);
      }
    });
  }

  servicesOf(orgId: string | undefined) {
    const away = this.awayCatalog();
    const list = away && away.orgId === orgId ? away.list : this.catalog();
    return list.flatMap((c) => c.subcategories.flatMap((s) => s.services));
  }

  needCatalog(orgId: string): void {
    const lang = this.prefs.lang();
    const have = this.awayCatalog();
    if (orgId === this.me()?.membership?.orgId || (have?.orgId === orgId && have.lang === lang)) return;
    void this.api.catalog(orgId, lang).then((list) => this.awayCatalog.set({ orgId, lang, list })).catch(() => undefined);
  }

  async loadMe(): Promise<VendorMe> {
    const me = await this.api.me();
    this.me.set(me);
    return me;
  }

  async loadJobs(): Promise<void> {
    const jobs = await this.api.jobs();
    this.jobs.set(jobs);
    this.track(jobs.find((j) => j.status === 'ON_THE_WAY') ?? null);
  }

  /** Share the location only for a job that is on the way. */
  track(job: Job | null): void {
    this.travelling.set(job?.status === 'ON_THE_WAY' ? job.id : null);
  }

  async setOnline(on: boolean): Promise<void> {
    if (on) this.unlockSound();
    await this.api.online(on);
    this.me.update((m) => (m?.membership ? { ...m, membership: { ...m.membership, online: on } } : m));
  }

  /* ───────────── offers ───────────── */

  private async checkOffers(): Promise<void> {
    if (this.offer()) return;
    const next = (await this.api.offers().catch(() => [])).find((o) => !this.dismissed.has(o.offerId) && o.secondsLeft > 2);
    if (!next || this.offer()) return;
    this.deadline = performance.now() + next.secondsLeft * 1000;
    this.secondsLeft.set(next.secondsLeft);
    this.offer.set(next);
    this.ring();
    void this.voice.say(this.offerSpeech(next)); // always spoken: hands are often busy
  }

  offerSpeech(o: Offer): string {
    return [
      this.i.t('offer.new'),
      o.items.map((x) => x.name).join(', '),
      o.area.area,
      `${this.i.date(o.slotStart, { weekday: 'long' })}, ${this.i.date(o.slotStart, { hour: 'numeric', hour12: true })}`,
      this.i.t('say.rupees', { n: Math.round(o.earningsPaise / 100) }),
    ].join('. ');
  }

  closeOffer(): void {
    const o = this.offer();
    if (o) this.dismissed.add(o.offerId);
    this.offer.set(null);
  }

  /** Browsers allow sound only after a touch; going online is that touch. */
  private unlockSound(): void {
    try {
      this.audio ??= new AudioContext();
      void this.audio.resume();
    } catch {
      /* no sound on this device */
    }
  }

  private ring(): void {
    navigator.vibrate?.([400, 200, 400, 200, 600]);
    const a = this.audio;
    if (!a || a.state !== 'running') return;
    [0, 0.25, 0.5].forEach((at, n) => {
      const osc = a.createOscillator();
      const gain = a.createGain();
      osc.frequency.value = [660, 880, 1100][n];
      gain.gain.setValueAtTime(0.25, a.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.001, a.currentTime + at + 0.22);
      osc.connect(gain).connect(a.destination);
      osc.start(a.currentTime + at);
      osc.stop(a.currentTime + at + 0.24);
    });
  }
}
