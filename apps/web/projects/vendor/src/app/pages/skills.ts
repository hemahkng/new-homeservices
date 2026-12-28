import { Component, computed, inject, signal } from '@angular/core';
import { IonContent, NavController } from '@ionic/angular';
import { Bar, I18n, Ui } from '@hs/web';
import { Api } from '../core/api';
import { Work } from '../core/work';
import { ServicesPicker } from '../shared/services-picker';

@Component({
  imports: [IonContent, Bar, ServicesPicker],
  template: `
    <hs-bar [title]="i.t('join.skills')" back="/tabs/me" />
    <ion-content><div class="wrap wide">
      <p class="note">{{ i.t('me.skills_note') }}</p>
      <hs-services-picker [catalog]="work.catalog()" [(picked)]="picked" [waiting]="waiting()" />
    </div></ion-content>
    <div class="dock"><div><button type="button" class="btn block" [disabled]="busy() || !picked().length" (click)="save()">{{ i.t('cal.save') }}</button></div></div>
  `,
})
export class SkillsPage {
  protected readonly i = inject(I18n);
  protected readonly work = inject(Work);
  protected readonly busy = signal(false);
  protected readonly picked = signal<string[]>(this.work.me()?.skills.map((s) => s.serviceId) ?? []);
  protected readonly waiting = computed(() => this.work.me()?.skills.filter((s) => !s.approved).map((s) => s.serviceId) ?? []);
  private readonly api = inject(Api);
  private readonly ui = inject(Ui);
  private readonly nav = inject(NavController);

  protected async save(): Promise<void> {
    this.busy.set(true);
    try {
      this.work.me.set(await this.api.setSkills(this.picked()));
      this.ui.show(this.i.t('cal.saved'));
      void this.nav.navigateBack('/tabs/me');
    } catch (e) {
      this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
