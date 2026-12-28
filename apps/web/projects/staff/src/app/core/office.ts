import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Permission, RoleKey, rolesAllow } from '@hs/shared';
import { API, store } from '@hs/web';

export interface Org { id: string; code: string; name: string; type: string; status: string; statusReason: string | null }
export interface OfficeMe { id: string; name: string | null; roles: { roleKey: RoleKey; orgId: string | null }[]; calls: boolean }

/** Who is logged in, what they may do, and which branch they are looking at. */
@Injectable({ providedIn: 'root' })
export class Office {
  private readonly http = inject(HttpClient);
  readonly me = signal<OfficeMe | null>(null);
  readonly orgs = signal<Org[]>([]);
  readonly isHq = computed(() => this.me()?.roles.some((r) => r.orgId === null) ?? false);
  readonly picked = signal<string | null>(store.get('branch', null));
  /** The one branch in view, or null when head office looks at all of them. */
  readonly orgId = computed(() => (this.isHq() ? this.picked() : (this.me()?.roles[0]?.orgId ?? null)));
  readonly org = computed(() => this.orgs().find((o) => o.id === this.orgId()) ?? null);

  can(perm: Permission, orgId?: string | null): boolean {
    return rolesAllow(this.me()?.roles ?? [], perm, orgId);
  }
  code(orgId: string): string {
    return this.orgs().find((o) => o.id === orgId)?.code ?? '';
  }

  async load(): Promise<void> {
    const [me, orgs] = await Promise.all([this.get<OfficeMe>('me'), this.get<Org[]>('orgs')]);
    this.me.set(me);
    this.orgs.set(orgs);
    if (this.picked() && (!this.isHq() || !orgs.some((o) => o.id === this.picked()))) this.pick(null);
  }

  pick(orgId: string | null): void {
    store.set('branch', orgId);
    this.picked.set(orgId);
  }

  get<T>(path: string, params: Record<string, string | number | undefined | null> = {}): Promise<T> {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, string>;
    return firstValueFrom(this.http.get<T>(`${API}/staff/${path}`, { params: clean }));
  }
  send<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body: unknown = {}): Promise<T> {
    return firstValueFrom(this.http.request<T>(method, `${API}/staff/${path}`, { body }));
  }
  file(path: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${API}/staff/${path}`, { responseType: 'blob' }));
  }
  invoice(id: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${API}/invoices/${id}/file`, { responseType: 'blob' }));
  }
  open<T>(path: string, params: Record<string, string>): Promise<T> {
    return firstValueFrom(this.http.get<T>(`${API}/${path}`, { params }));
  }
}
