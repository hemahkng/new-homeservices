import type { AddressSnapshot, ComplaintKind, OrderStatus } from '@hs/shared';

export interface Variant { id: string; code: string; name: string; pricePaise: number; durationMin: number; warrantyDays: number }
export interface Service { id: string; code: string; name: string; search: string; variants: Variant[] }
export interface Subcategory { id: string; code: string; name: string; services: Service[] }
export interface Category { id: string; code: string; name: string; subcategories: Subcategory[] }

export interface Serviceability { served: boolean; orgId?: string }
export interface ServedArea { zoneId: string; orgId: string; name: string; nameEn: string; defaultLang: string; lat: number; lng: number }

export interface Address extends AddressSnapshot { id: string; label?: string | null }
export type NewAddress = Omit<Address, 'id'>;

export interface PayInfo { orderNo: string; branch: string; amountPaise: number; paidPaise: number }
export interface Slot { start: string; end: string; available: boolean; days: number; parts: number }
export interface QuotePart { variantIds: string[]; slotStart: string; slotEnd: string; days: number; totalPaise: number; stages: { pct: number; amountPaise: number }[] | null }
export interface Quote {
  quoteId: string;
  expiresAt: string;
  lines: { variantId: string; qty: number; linePaise: number; name: Record<string, string> }[];
  parts: QuotePart[];
  taxIncludedPaise: number;
  /** Before a code. */
  subtotalPaise: number;
  discountPaise: number;
  coupon: string | null;
  totalPaise: number;
}

export interface GatewayOrder { keyId: string; gatewayOrderId: string; amountPaise: number; currency: string; receipt: string; notes: Record<string, string>; group: boolean; test: boolean }

export interface OrderItem { id: string; variantId: string; name: string; qty: number; linePaise: number; isExtra: boolean; state: 'OK' | 'WAITING_APPROVAL' | 'DECLINED' }
export interface Invoice { id: string; kind: 'INVOICE' | 'RECEIPT' | 'CREDIT_NOTE' | 'DEBIT_NOTE'; number: string; totalPaise: number }
export interface Order {
  id: string;
  orderNo: string;
  status: OrderStatus;
  slotStart: string;
  slotEnd: string;
  paymentMode: 'ONLINE_PREPAID' | 'PAY_AFTER' | 'STAGES';
  kind: 'JOB' | 'REVISIT';
  days: number;
  /** What should be paid now for the work. */
  payNowPaise: number;
  stages: { pct: number; amountPaise: number; state: 'PAID' | 'DUE' | 'LATER' }[] | null;
  /** Other vendors of the same cart; a free visit and the job it puts right. */
  related: { id: string; orderNo: string; status: OrderStatus; slotStart: string; how: 'SAME_CART' | 'REVISIT' | 'FIRST' }[];
  photos: { id: string; kind: 'BEFORE' | 'PROGRESS' | 'AFTER'; takenAt: string }[];
  /** A masked call to the worker is possible now. */
  canCall: boolean;
  /** Messages with the worker; null when switched off. */
  chat: { open: boolean; unread: number } | null;
  discountPaise: number;
  totalPaise: number;
  paidPaise: number;
  items: OrderItem[];
  timeline: { status: OrderStatus; at: string }[];
  address: AddressSnapshot;
  startOtp: string;
  vendor: { name: string | null; rating: number; hasPhoto: boolean } | null;
  /** Charged if the customer cancels now. */
  cancelFeePaise: number;
  fee: { status: 'DUE' | 'PAID' | 'WAIVED'; feePaise: number; duePaise: number } | null;
  invoices: Invoice[];
  rating: { stars: number } | null;
  canRate: boolean;
  canComplain: boolean;
  complaints: { id: string; kind: ComplaintKind; status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED'; resolution: string | null; photos: number }[];
  /** The vendor says they got the money: waiting for this customer's answer, or refused. */
  claim: { status: 'WAITING' | 'DENIED'; method: 'CASH' | 'UPI_TO_VENDOR'; amountPaise: number; at: string } | null;
  canPayOnline: boolean;
  canMove: boolean;
  vendorLocation: { lat: number; lng: number; at: string } | null;
}
export type OrderSummary = Pick<Order, 'id' | 'orderNo' | 'status' | 'slotStart' | 'totalPaise'> & { feeDue: boolean; payNow: boolean; kind: 'JOB' | 'REVISIT' };

export interface AppConfigResponse { features: Record<string, { enabled: boolean; config: Record<string, unknown> }> }
