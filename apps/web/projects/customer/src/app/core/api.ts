import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Address, AppConfigResponse, Category, GatewayOrder, NewAddress, Order, OrderSummary, PayInfo, Quote, ServedArea, Serviceability, Slot } from './models';
import { API } from '@hs/web';

type Params = Record<string, string | number>;

/** Every API call the customer app makes, typed. */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);
  private get<T>(path: string, params: Params = {}): Promise<T> {
    return firstValueFrom(this.http.get<T>(`${API}/${path}`, { params }));
  }
  private post<T>(path: string, body: unknown = {}): Promise<T> {
    return firstValueFrom(this.http.post<T>(`${API}/${path}`, body));
  }

  areas = (lang: string) => this.get<ServedArea[]>('areas', { lang });
  serviceability = (lat: number, lng: number) => this.get<Serviceability>('serviceability', { lat, lng });
  config = (orgId: string) => this.get<AppConfigResponse>('config', { orgId });
  catalog = (orgId: string, lang: string) => this.get<Category[]>('catalog/tree', { orgId, lang });

  addresses = () => this.get<Address[]>('addresses');
  /** The typed address on the map; null when it is not known there. */
  findPlace = (a: { line1: string; area: string; city: string; pincode: string }) => this.post<{ found: { lat: number; lng: number; exact: boolean } | null }>('maps/find', a).then((r) => r.found);
  placeName = (lat: number, lng: number) => this.post<{ place: { road: string; pincode: string } | null }>('maps/place', { lat, lng }).then((r) => r.place);
  changeAddress = (id: string, a: NewAddress) => firstValueFrom(this.http.put<Address & { serviceability: Serviceability }>(`${API}/addresses/${id}`, a));
  addAddress = (a: NewAddress) => this.post<Address & { serviceability: Serviceability }>('addresses', a);
  quote = (addressId: string, items: { variantId: string; qty: number }[], slotStart: string, couponCode?: string) => this.post<Quote>('quotes', { addressId, items, slotStart, couponCode });
  slots = (addressId: string, items: { variantId: string; qty: number }[], date: string) => this.get<Slot[]>('slots', { addressId, items: items.map((x) => `${x.variantId}:${x.qty}`).join(','), date });
  book = (b: { quoteId: string; addressId: string; slotStart: string; paymentMode: string }) =>
    this.post<{ order: Order; payment: GatewayOrder | null }>('orders', b);

  orders = () => this.get<OrderSummary[]>('orders');
  order = (id: string) => this.get<Order>(`orders/${id}`);
  vendorPhoto = (id: string) => firstValueFrom(this.http.get(`${API}/orders/${id}/vendor-photo`, { responseType: 'blob' }));
  /** `feePaise` is the fee shown when the customer said yes; the server refuses if it has grown. */
  cancel = (id: string, feePaise: number) => this.post<Order>(`orders/${id}/cancel`, { feePaise });
  rate = (id: string, r: { stars: number; tags: string[]; comment?: string }) => this.post<unknown>(`orders/${id}/rating`, r);
  complain = (id: string, c: { kind: string; text?: string }) => this.post<{ id: string }>(`orders/${id}/complaints`, c);
  complaintPhoto = (id: string, photo: Blob) => {
    const f = new FormData();
    f.append('file', photo, 'photo.jpg');
    return this.post<unknown>(`complaints/${id}/photos`, f);
  };
  invoice = (id: string) => firstValueFrom(this.http.get(`${API}/invoices/${id}/file`, { responseType: 'blob' }));
  decideExtra = (id: string, itemId: string, approve: boolean) => this.post<Order>(`orders/${id}/extra-items/${itemId}/decision`, { approve });
  pay = (id: string) => this.post<GatewayOrder>(`orders/${id}/pay`);
  payVerify = (id: string, p: { paymentId: string; gatewayOrderId: string; signature: string }) => this.post<unknown>(`orders/${id}/pay/verify`, p);
  call = (id: string) => this.post<{ ringing: true }>(`orders/${id}/call`);
  orderSlots = (id: string, date: string) => this.get<Slot[]>(`orders/${id}/slots`, { date });
  reschedule = (id: string, slotStart: string) => this.post<Order>(`orders/${id}/reschedule`, { slotStart });
  paidToVendor = (id: string, yes: boolean) => this.post<Order>(`orders/${id}/paid-to-vendor`, { yes });
  linkInfo = (token: string) => this.get<PayInfo>(`pay/${encodeURIComponent(token)}`);
  linkPay = (token: string) => this.post<GatewayOrder>(`pay/${encodeURIComponent(token)}`);
  linkVerify = (token: string, p: { paymentId: string; gatewayOrderId: string; signature: string }) => this.post<unknown>(`pay/${encodeURIComponent(token)}/verify`, p);
  linkTestPay = (token: string) => this.post<unknown>(`pay/${encodeURIComponent(token)}/test-pay`);
  testPay = (id: string, group: boolean) => this.post<unknown>(`orders/${id}/test-pay`, { group });
  jobPhoto = (id: string, photoId: string) => firstValueFrom(this.http.get(`${API}/orders/${id}/photos/${photoId}/file`, { responseType: 'blob' }));

  photoRequest = (b: { lat: number; lng: number; text?: string; voiceMode: boolean }) => this.post<{ leadId: string }>('photo-requests', b);
  requestPhoto = (id: string, photo: Blob) => {
    const f = new FormData();
    f.append('file', photo, 'photo.jpg');
    return this.post<{ photos: number }>(`photo-requests/${id}/photos`, f);
  };
  callMeBack = (b: { mobile: string; name?: string; lang: string; lat: number; lng: number; context: Record<string, unknown> }) =>
    this.post<{ leadId: string }>('leads/call-me-back', b);
}
