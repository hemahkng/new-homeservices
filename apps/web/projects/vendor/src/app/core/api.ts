import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { OrderStatus } from '@hs/shared';
import { API } from '@hs/web';

export type DocType = 'SELFIE' | 'AADHAAR' | 'PAN' | 'ADDRESS' | 'CERTIFICATE' | 'POLICE';
export interface VendorMe {
  name: string | null;
  kycStatus: 'PENDING' | 'SUBMITTED' | 'CHANGES_NEEDED' | 'APPROVED';
  rating: number;
  ratingCount: number;
  membership: { id: string; orgId: string; status: string; online: boolean; radiusKm: number; baseLat: number; baseLng: number } | null;
  skills: { serviceId: string; approved: boolean }[];
  documents: { id: string; type: DocType; status: 'PENDING' | 'APPROVED' | 'REJECTED'; rejectReason: string | null; expiresOn: string | null }[];
  payout: { kind: 'UPI' | 'BANK'; holder: string; hint: string } | null;
  missing: string[];
  move: Move | null;
  termsVersion: string;
}
export interface Move { id: string; kind: 'TRAVEL' | 'TRANSFER'; status: 'REQUESTED' | 'APPROVED' | 'REJECTED'; orgId: string; org: string; from: string | null; to: string | null; homeToo: boolean; reason: string | null }
export interface MoveRequest { kind: 'TRAVEL' | 'TRANSFER'; orgId: string; baseLat: number; baseLng: number; radiusKm: number; from?: string; days?: number; homeToo?: boolean }
export interface Offer {
  offerId: string;
  orderId: string;
  secondsLeft: number;
  slotStart: string;
  slotEnd: string;
  area: { area: string; city: string; pincode: string };
  items: { variantId: string; name: string; qty: number }[];
  earningsPaise: number;
  days: number;
  kind: 'JOB' | 'REVISIT';
}
export interface Job {
  id: string;
  orderNo: string;
  orgId: string;
  status: OrderStatus;
  slotStart: string;
  slotEnd: string;
  totalPaise: number;
  paidPaise: number;
  earningsPaise: number;
  items: { id: string; name: string; qty: number; linePaise: number; isExtra: boolean; state: 'OK' | 'WAITING_APPROVAL' | 'DECLINED' }[];
  photos: { BEFORE: number; PROGRESS: number; AFTER: number };
  kind: 'JOB' | 'REVISIT';
  days: number;
  payNowPaise: number;
  claim: { status: 'WAITING' | 'DENIED'; method: 'CASH' | 'UPI_TO_VENDOR'; amountPaise: number } | null;
  canPayOnline: boolean;
  stages: { pct: number; amountPaise: number; state: 'PAID' | 'DUE' | 'LATER' }[] | null;
  stageReached: number;
  address: { line1?: string; line2?: string | null; landmark?: string | null; area: string; city: string; pincode: string; lat?: number; lng?: number };
  customer: { name: string | null };
  canCall: boolean;
  chat: { open: boolean; unread: number } | null;
}
export interface Variant { id: string; code: string; name: string; pricePaise: number }
export interface Service { id: string; code: string; name: string; variants: Variant[] }
export interface Category { id: string; code: string; name: string; subcategories: { id: string; name: string; services: Service[] }[] }
export interface Area { zoneId: string; orgId: string; name: string; lat: number; lng: number }
export interface Day { weekday: number; startMin: number; endMin: number }
export interface Schedule { days: Day[]; leaves: { id: string; from: string; to: string; emergency: boolean }[] }
export interface Earnings {
  today: { paise: number; jobs: number };
  week: { paise: number; jobs: number };
  month: { paise: number; jobs: number };
  earnedPaise: number;
  cashHeldPaise: number;
  balancePaise: number;
  fees: { orderId: string; at: string; area: string; paise: number }[];
  transfers: { id: string; direction: 'OUT' | 'IN'; amountPaise: number; method: 'UPI' | 'BANK' | 'CASH'; reference: string | null; paidOn: string; branch: string | null }[];
  branches: { orgId: string; name: string; earnedPaise: number; cashHeldPaise: number; balancePaise: number }[];
  jobs: { orderId: string; orderNo: string; at: string; area: string; branch: string | null; totalPaise: number; commissionPaise: number; earnedPaise: number }[];
}

/** Every API call the vendor app makes, typed. */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);
  private req<T>(method: string, path: string, body?: unknown): Promise<T> {
    return firstValueFrom(this.http.request<T>(method, `${API}/${path}`, { body }));
  }
  private form(fields: Record<string, string | number | undefined>, file: Blob): FormData {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) f.set(k, String(v));
    f.set('file', file, 'photo.jpg');
    return f;
  }

  areas = (lang: string) => this.req<Area[]>('GET', `areas?lang=${lang}`);
  catalog = (orgId: string, lang: string) => this.req<Category[]>('GET', `catalog/tree?orgId=${orgId}&lang=${lang}`);

  me = () => this.req<VendorMe>('GET', 'vendor/me');
  register = (b: { name: string; orgId: string; baseLat: number; baseLng: number; radiusKm: number; serviceIds: string[] }) => this.req<VendorMe>('POST', 'vendor/register', b);
  setSkills = (serviceIds: string[]) => this.req<VendorMe>('PUT', 'vendor/skills', { serviceIds });
  document = (type: DocType, file: Blob, aadhaarLast4?: string) => this.req<VendorMe>('POST', 'vendor/documents', this.form({ type, aadhaarLast4 }, file));
  payout = (b: { kind: 'UPI' | 'BANK'; holder: string; account: string; ifsc?: string }) => this.req<VendorMe>('PUT', 'vendor/payout', b);
  submit = (termsVersion: string) => this.req<VendorMe>('POST', 'vendor/submit', { termsVersion });

  move = (b: MoveRequest) => this.req<VendorMe>('POST', 'vendor/moves', b);
  stopMove = (id: string) => this.req<VendorMe>('DELETE', `vendor/moves/${id}`);

  online = (online: boolean) => this.req<{ online: boolean }>('PUT', 'vendor/online', { online });
  offers = () => this.req<Offer[]>('GET', 'vendor/offers');
  accept = (offerId: string) => this.req<{ orderId: string }>('POST', `vendor/offers/${offerId}/accept`);
  reject = (offerId: string) => this.req<unknown>('POST', `vendor/offers/${offerId}/reject`);

  jobs = () => this.req<Job[]>('GET', 'vendor/jobs?status=ASSIGNED,ON_THE_WAY,ARRIVED,IN_PROGRESS,COMPLETED');
  job = (id: string) => this.req<Job>('GET', `vendor/jobs/${id}`);
  call = (id: string) => this.req<{ ringing: true }>('POST', `vendor/jobs/${id}/call`);
  step = (id: string, step: 'on-the-way' | 'complete' | 'no-show' | 'stage') => this.req<Job>('POST', `vendor/jobs/${id}/${step}`);
  arrived = (id: string, p: { lat: number; lng: number }) => this.req<Job>('POST', `vendor/jobs/${id}/arrived`, p);
  start = (id: string, otp: string) => this.req<Job>('POST', `vendor/jobs/${id}/start`, { otp });
  photo = (id: string, kind: 'BEFORE' | 'PROGRESS' | 'AFTER', p: { lat: number; lng: number; takenAt: string }, file: Blob) => this.req<Job>('POST', `vendor/jobs/${id}/photos`, this.form({ kind, ...p }, file));
  extra = (id: string, variantId: string, qty: number) => this.req<Job>('POST', `vendor/jobs/${id}/extra-items`, { variantId, qty });
  collect = (id: string, amountPaise: number, method: 'CASH' | 'UPI_TO_VENDOR') => this.req<Job>('POST', `vendor/jobs/${id}/collect`, { amountPaise, method });
  /** For the QR code: the customer pays the branch online. */
  payLink = (id: string) => this.req<{ url: string; amountPaise: number }>('POST', `vendor/jobs/${id}/pay-link`, {});
  location = (id: string, p: { lat: number; lng: number }) => this.req<{ tracking: boolean }>('POST', `vendor/jobs/${id}/location`, p);

  schedule = () => this.req<Schedule>('GET', 'vendor/schedule');
  setSchedule = (days: Day[]) => this.req<Schedule>('PUT', 'vendor/schedule', { days });
  addLeave = (from: string, to: string, giveUpJobs: boolean) => this.req<Schedule>('POST', 'vendor/leaves', { from, to, giveUpJobs });
  removeLeave = (id: string) => this.req<Schedule>('DELETE', `vendor/leaves/${id}`);
  earnings = () => this.req<Earnings>('GET', 'vendor/earnings');
  help = (context: Record<string, unknown>) => this.req<unknown>('POST', 'vendor/help', { context });
}
