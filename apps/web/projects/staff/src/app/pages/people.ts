import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { ROLE_KEYS, RoleKey } from '@hs/shared';
import { Page } from '../core/page';
import { Dialog } from '../shared/bits';

interface Person { id: string; userId: string; name: string | null; mobile: string; roleKey: RoleKey; orgId: string | null; orgName: string | null }

@Component({
  imports: [FormsModule, Dialog],
  template: `
    <div class="page"><div class="head"><h1>{{ i.t('menu.staff') }}</h1><button type="button" class="btn" (click)="adding.set(true)">{{ i.t('ppl.add') }}</button></div>
      <div class="tbl"><table><thead><tr><th>{{ i.t('login.name') }}</th><th>{{ i.t('login.mobile') }}</th><th>{{ i.t('ppl.role') }}</th><th>{{ i.t('app.branch') }}</th><th></th></tr></thead><tbody>
        @for (p of list(); track p.id) { <tr><td><b>{{ p.name }}</b></td><td>{{ p.mobile }}</td><td>{{ i.t('role.' + p.roleKey) }}</td><td>{{ p.orgName ?? i.t('app.hq') }}</td><td>@if (p.userId !== office.me()?.id && mayRemove(p)) { <button type="button" class="btn danger" (click)="removing.set(p)">{{ i.t('ppl.remove') }}</button> }</td></tr> }
      </tbody></table></div>
      <of-dialog [open]="adding()" [title]="i.t('ppl.add')" (closed)="adding.set(false)">
        <form class="stack" (ngSubmit)="add()"><label class="field"><span>{{ i.t('login.name') }}</span><input name="n" maxlength="80" [(ngModel)]="name" /></label><label class="field"><span>{{ i.t('login.mobile') }}</span><input name="m" inputmode="numeric" maxlength="14" [(ngModel)]="mobile" /></label>
          <label class="field"><span>{{ i.t('ppl.role') }}</span><select name="r" [(ngModel)]="role">@for (r of roles(); track r) { <option [value]="r">{{ i.t('role.' + r) }}</option> }</select><span class="muted">{{ i.t('role.' + role() + '_sub') }}</span></label>
          @if (office.isHq() && !role().startsWith('HQ')) { <label class="field"><span>{{ i.t('app.branch') }}</span><select name="o" [(ngModel)]="org">@for (o of office.orgs(); track o.id) { <option [value]="o.id">{{ o.name }}</option> }</select></label> }
          <div class="row"><button type="button" class="btn quiet" (click)="adding.set(false)">{{ i.t('common.close') }}</button><span class="grow"></span><button class="btn" [disabled]="busy() || name().trim().length < 2 || mobile().length < 10 || (office.isHq() && !role().startsWith('HQ') && !org())">{{ i.t('ppl.add') }}</button></div></form>
      </of-dialog>
      <of-dialog [open]="!!removing()" [title]="i.t('ppl.sure', { n: removing()?.name ?? '' })" (closed)="removing.set(null)"><p>{{ i.t('ppl.sure_sub') }}</p><div class="row"><button type="button" class="btn quiet" (click)="removing.set(null)">{{ i.t('common.close') }}</button><span class="grow"></span><button type="button" class="btn danger" [disabled]="busy()" (click)="remove()">{{ i.t('ppl.remove') }}</button></div></of-dialog>
    </div>
  `,
})
export class PeoplePage extends Page {
  protected readonly list = signal<Person[]>([]);
  protected readonly adding = signal(false);
  protected readonly removing = signal<Person | null>(null);
  protected readonly name = signal('');
  protected readonly mobile = signal('');
  protected readonly role = signal<RoleKey>('ORG_EXECUTIVE');
  protected readonly org = signal<string>(this.office.orgId() ?? '');
  protected readonly roles = computed(() => (this.office.isHq() ? [...ROLE_KEYS] : (['ORG_EXECUTIVE', 'ORG_FINANCE'] as RoleKey[])));
  constructor() {
    super();
    const org = inject(ActivatedRoute).snapshot.queryParams['org'] as string | undefined;
    if (org) {
      this.org.set(org);
      this.role.set('ORG_ADMIN');
      this.adding.set(true);
    }
    void this.act(() => this.load());
  }
  private async load(): Promise<void> {
    this.list.set(await this.office.get<Person[]>('users', { orgId: this.office.orgId() }));
  }
  protected mayRemove(p: Person): boolean {
    return this.office.isHq() || ['ORG_EXECUTIVE', 'ORG_FINANCE'].includes(p.roleKey);
  }
  protected add(): void {
    void this.act(async () => {
      const orgId = this.role().startsWith('HQ') ? undefined : this.office.isHq() ? this.org() : this.office.orgId();
      await this.office.send('POST', 'users', { name: this.name().trim(), mobile: this.mobile(), roleKey: this.role(), orgId });
      this.adding.set(false);
      this.name.set('');
      this.mobile.set('');
      await this.load();
    }, 'ppl.added');
  }
  protected remove(): void {
    void this.act(async () => {
      await this.office.send('DELETE', `users/${this.removing()!.id}`);
      this.removing.set(null);
      await this.load();
    }, 'ppl.removed');
  }
}
