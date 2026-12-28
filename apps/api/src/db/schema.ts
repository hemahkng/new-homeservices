import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  numeric,
  primaryKey,
  index,
  uniqueIndex,
  doublePrecision,
  smallint,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const orgId = () => uuid('org_id').notNull();

/* ───────────────────────── Organisations ───────────────────────── */

export const orgs = pgTable('orgs', {
  id: id(),
  code: text('code').notNull().unique(), // CHN, PTR, TPT
  name: text('name').notNull(),
  type: text('type').notNull(), // HQ_OWNED | FRANCHISE
  status: text('status').notNull().default('DRAFT'), // DRAFT | LIVE | WARNED | PAUSED | SUSPENDED | CLOSED
  statusReason: text('status_reason'),
  legalName: text('legal_name'),
  gstin: text('gstin'),
  billingAddress: text('billing_address'),
  defaultLang: text('default_lang').notNull().default('ta'),
  createdAt: createdAt(),
});

export const orgAgreements = pgTable('org_agreements', {
  id: id(),
  orgId: orgId(),
  shareModel: text('share_model').notNull(), // COMMISSION_SHARE | GMV_SHARE | HQ_OWNED
  sharePct: numeric('share_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  platformFeePaise: integer('platform_fee_paise').notNull().default(0),
  dueDays: integer('due_days').notNull().default(7),
  validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
  validTo: timestamp('valid_to', { withTimezone: true }),
});

export const orgPaymentAccounts = pgTable('org_payment_accounts', {
  orgId: uuid('org_id').primaryKey(),
  provider: text('provider').notNull().default('RAZORPAY'),
  keyId: text('key_id').notNull(),
  keySecretEnc: text('key_secret_enc').notNull(), // encrypted with KMS in production
  webhookSecretEnc: text('webhook_secret_enc').notNull(),
});

export const zones = pgTable('zones', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
  pincodes: text('pincodes').array().notNull().default([]),
  polygon: jsonb('polygon').$type<[number, number][] | null>(), // [lng, lat] ring; PostGIS in production
  active: boolean('active').notNull().default(true),
});

export const orgCounters = pgTable(
  'org_counters',
  {
    orgId: orgId(),
    year: integer('year').notNull(),
    seq: integer('seq').notNull().default(0),
  },
  (t) => ({ pk: primaryKey({ columns: [t.orgId, t.year] }) }),
);

/* ───────────────────────── Users and access ───────────────────────── */

export const users = pgTable('users', {
  id: id(),
  mobile: text('mobile').notNull().unique(),
  name: text('name'),
  email: text('email'),
  lang: text('lang').notNull().default('ta'),
  voiceMode: boolean('voice_mode').notNull().default(false),
  kind: text('kind').notNull(), // CUSTOMER | VENDOR | STAFF
  status: text('status').notNull().default('ACTIVE'),
  tokenVer: integer('token_ver').notNull().default(1),
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // status DELETED: asked to be forgotten
  createdAt: createdAt(),
});

export const staffRoles = pgTable('staff_roles', {
  id: id(),
  userId: uuid('user_id').notNull(),
  orgId: uuid('org_id'), // null = HQ (all orgs)
  roleKey: text('role_key').notNull(),
  zoneIds: uuid('zone_ids').array().notNull().default([]),
});

export const addresses = pgTable('addresses', {
  id: id(),
  userId: uuid('user_id').notNull(),
  label: text('label'),
  line1: text('line1').notNull(),
  line2: text('line2'),
  landmark: text('landmark'),
  area: text('area').notNull(),
  city: text('city').notNull(),
  pincode: text('pincode').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  createdAt: createdAt(),
});

/* ───────────────────────── Vendors ───────────────────────── */

export const vendors = pgTable('vendors', {
  id: id(),
  userId: uuid('user_id').notNull().unique(),
  kycStatus: text('kyc_status').notNull().default('PENDING'),
  aadhaarLast4: text('aadhaar_last4'),
  ratingAvg: numeric('rating_avg', { precision: 3, scale: 2 }).notNull().default('0'),
  ratingCount: integer('rating_count').notNull().default(0),
  createdAt: createdAt(),
});

export const vendorMemberships = pgTable(
  'vendor_memberships',
  {
    id: id(),
    vendorId: uuid('vendor_id').notNull(),
    orgId: orgId(),
    type: text('type').notNull().default('HOME'), // HOME | GUEST (works here for some days) | FORMER (moved away)
    status: text('status').notNull().default('PENDING'), // PENDING | ACTIVE | ENDED | BLOCKED
    commissionTier: text('commission_tier'),
    maxJobsPerDay: integer('max_jobs_per_day').notNull().default(6),
    baseLat: doublePrecision('base_lat').notNull(),
    baseLng: doublePrecision('base_lng').notNull(),
    radiusKm: doublePrecision('radius_km').notNull().default(10),
    online: boolean('online').notNull().default(true),
    validFrom: timestamp('valid_from', { withTimezone: true }), // GUEST: first and last moment
    validTo: timestamp('valid_to', { withTimezone: true }),
  },
  (t) => ({ uq: uniqueIndex('vendor_memberships_vendor_org').on(t.vendorId, t.orgId) }),
);

export const vendorSkills = pgTable('vendor_skills', {
  id: id(),
  orgId: orgId(),
  membershipId: uuid('membership_id').notNull(),
  serviceId: uuid('service_id').notNull(),
  approved: boolean('approved').notNull().default(false),
});

export const vendorSchedules = pgTable('vendor_schedules', {
  id: id(),
  orgId: orgId(),
  membershipId: uuid('membership_id').notNull(),
  weekday: smallint('weekday').notNull(), // 0 = Sunday … 6 = Saturday (Asia/Kolkata)
  startMin: integer('start_min').notNull(), // minutes from midnight, e.g. 540 = 09:00
  endMin: integer('end_min').notNull(),
});

export const vendorLeaves = pgTable('vendor_leaves', {
  id: id(),
  orgId: orgId(),
  membershipId: uuid('membership_id').notNull(),
  fromTs: timestamp('from_ts', { withTimezone: true }).notNull(),
  toTs: timestamp('to_ts', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('APPROVED'),
  emergency: boolean('emergency').notNull().default(false),
  moveId: uuid('move_id'), // away because of a trip, not a holiday
});

/** A vendor asks to work in another branch: for some days, or for good. Belongs to the branch that decides. */
export const vendorMoves = pgTable(
  'vendor_moves',
  {
    id: id(),
    orgId: orgId(),
    vendorId: uuid('vendor_id').notNull(),
    fromOrgId: uuid('from_org_id').notNull(),
    kind: text('kind').notNull(), // TRAVEL | TRANSFER
    status: text('status').notNull(), // REQUESTED | APPROVED | REJECTED | CANCELLED | ENDED
    fromTs: timestamp('from_ts', { withTimezone: true }),
    toTs: timestamp('to_ts', { withTimezone: true }),
    homeToo: boolean('home_too').notNull().default(false),
    baseLat: doublePrecision('base_lat').notNull(),
    baseLng: doublePrecision('base_lng').notNull(),
    radiusKm: doublePrecision('radius_km').notNull(),
    reason: text('reason'),
    decidedBy: uuid('decided_by'),
    createdAt: createdAt(),
  },
  (t) => ({ byVendor: index('vendor_moves_vendor').on(t.vendorId, t.createdAt), byOrg: index('vendor_moves_org').on(t.orgId, t.status) }),
);

/* ───────────────────────── Catalog ───────────────────────── */

export const categories = pgTable('categories', {
  id: id(),
  code: text('code').notNull().unique(),
  sort: integer('sort').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const subcategories = pgTable('subcategories', {
  id: id(),
  categoryId: uuid('category_id').notNull(),
  code: text('code').notNull().unique(),
  sort: integer('sort').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const services = pgTable('services', {
  id: id(),
  subcategoryId: uuid('subcategory_id').notNull(),
  code: text('code').notNull().unique(),
  sort: integer('sort').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const variants = pgTable('variants', {
  id: id(),
  serviceId: uuid('service_id').notNull(),
  code: text('code').notNull().unique(),
  basePricePaise: integer('base_price_paise').notNull(),
  minPricePaise: integer('min_price_paise').notNull(),
  maxPricePaise: integer('max_price_paise').notNull(),
  unit: text('unit').notNull().default('ITEM'),
  durationMin: integer('duration_min').notNull(),
  gstRate: numeric('gst_rate', { precision: 4, scale: 2 }).notNull().default('18'),
  sacCode: text('sac_code').notNull().default('998719'),
  warrantyDays: integer('warranty_days').notNull().default(30),
  sort: integer('sort').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const translations = pgTable(
  'translations',
  {
    entity: text('entity').notNull(), // category | subcategory | service | variant
    entityId: uuid('entity_id').notNull(),
    field: text('field').notNull(), // name | description
    lang: text('lang').notNull(),
    text: text('text').notNull(),
    reviewed: boolean('reviewed').notNull().default(true),
  },
  (t) => ({ pk: primaryKey({ columns: [t.entity, t.entityId, t.field, t.lang] }) }),
);

export const orgVariantPrices = pgTable(
  'org_variant_prices',
  {
    orgId: orgId(),
    variantId: uuid('variant_id').notNull(),
    pricePaise: integer('price_paise').notNull(),
    active: boolean('active').notNull().default(true),
  },
  (t) => ({ pk: primaryKey({ columns: [t.orgId, t.variantId] }) }),
);

export const commissionRules = pgTable('commission_rules', {
  id: id(),
  orgId: uuid('org_id'), // null = HQ rule
  scopeType: text('scope_type').notNull(), // DEFAULT | CATEGORY | SUBCATEGORY | SERVICE | VARIANT | MEMBERSHIP | TIER
  scopeId: text('scope_id'), // uuid of the scope, or tier name
  type: text('type').notNull().default('PERCENT'), // PERCENT | FLAT
  value: numeric('value', { precision: 10, scale: 2 }).notNull(),
  minPaise: integer('min_paise'),
  maxPaise: integer('max_paise'),
});

/* ───────────────────────── Settings ───────────────────────── */

export const featureSettings = pgTable(
  'feature_settings',
  {
    id: id(),
    featureKey: text('feature_key').notNull(),
    orgId: uuid('org_id'), // null = global default
    enabled: boolean('enabled').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    orgEditable: jsonb('org_editable').$type<Record<string, { min?: number; max?: number }>>().notNull().default({}),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ ix: index('feature_settings_key_org').on(t.featureKey, t.orgId) }),
);

/* ───────────────────────── Orders ───────────────────────── */

export const quotes = pgTable('quotes', {
  id: id(),
  orgId: orgId(),
  userId: uuid('user_id').notNull(),
  lines: jsonb('lines').$type<QuoteLine[]>().notNull(),
  totalPaise: integer('total_paise').notNull(),
  couponId: uuid('coupon_id'),
  discountPaise: integer('discount_paise').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** A code that takes something off the price. The branch bears it, like every discount from the office. */
export const coupons = pgTable('coupons', {
  id: id(),
  orgId: uuid('org_id'), // null = every branch (made by HQ)
  code: text('code').notNull().unique(),
  kind: text('kind').notNull(), // PERCENT | FLAT
  value: integer('value').notNull(), // percent, or paise
  maxPaise: integer('max_paise'), // PERCENT: never more than this
  minOrderPaise: integer('min_order_paise').notNull().default(0),
  fromTs: timestamp('from_ts', { withTimezone: true }).notNull(),
  toTs: timestamp('to_ts', { withTimezone: true }).notNull(),
  totalUses: integer('total_uses'), // null = no limit
  usesPerCustomer: integer('uses_per_customer').notNull().default(1),
  firstOrderOnly: boolean('first_order_only').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by').notNull(),
  createdAt: createdAt(),
});

export interface QuoteLine {
  variantId: string;
  serviceId: string;
  qty: number;
  unitPricePaise: number;
  linePaise: number;
  gstRate: number;
  taxablePaise: number;
  taxPaise: number;
  commissionPct: number;
  commissionPaise: number;
  durationMin: number;
  name: Record<string, string>;
}

export const orders = pgTable(
  'orders',
  {
    id: id(),
    orgId: orgId(),
    orderNo: text('order_no').notNull().unique(),
    parentOrderId: uuid('parent_order_id'), // REVISIT: the job that is put right
    kind: text('kind').notNull().default('JOB'), // JOB | REVISIT (free, under warranty)
    visitPayPaise: integer('visit_pay_paise').notNull().default(0), // REVISIT: what the branch pays the vendor
    couponId: uuid('coupon_id'),
    groupId: uuid('group_id'), // one cart that needed several vendors
    days: smallint('days').notNull().default(0), // working days; 0 = done in one visit
    stages: jsonb('stages').$type<number[]>(), // percentages: at booking, on the way, at the end
    stageReached: smallint('stage_reached').notNull().default(0),
    customerId: uuid('customer_id').notNull(),
    vendorMembershipId: uuid('vendor_membership_id'),
    status: text('status').notNull(),
    channel: text('channel').notNull().default('APP'),
    createdBy: uuid('created_by'),
    slotStart: timestamp('slot_start', { withTimezone: true }).notNull(),
    slotEnd: timestamp('slot_end', { withTimezone: true }).notNull(),
    addressSnapshot: jsonb('address_snapshot').notNull(),
    customerLang: text('customer_lang').notNull().default('ta'),
    subtotalPaise: integer('subtotal_paise').notNull(),
    discountPaise: integer('discount_paise').notNull().default(0),
    discountFundedBy: text('discount_funded_by').notNull().default('ORG'), // ORG | VENDOR | SHARED
    totalPaise: integer('total_paise').notNull(),
    commissionPaise: integer('commission_paise').notNull(),
    paidPaise: integer('paid_paise').notNull().default(0),
    paymentMode: text('payment_mode').notNull(), // ONLINE_PREPAID | PAY_AFTER | STAGES
    startOtp: text('start_otp').notNull(), // shown only to the customer
    earningsPostedAt: timestamp('earnings_posted_at', { withTimezone: true }),
    // Cancellation or nobody-at-home fee
    feePaise: integer('fee_paise').notNull().default(0),
    feeVendorPaise: integer('fee_vendor_paise').notNull().default(0), // the vendor's part, once the customer has paid
    feeHqPaise: integer('fee_hq_paise').notNull().default(0),
    feeStatus: text('fee_status'), // DUE | PAID | WAIVED
    feePaidAt: timestamp('fee_paid_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    byOrgStatus: index('orders_org_status_slot').on(t.orgId, t.status, t.slotStart),
    byVendor: index('orders_vendor_slot').on(t.vendorMembershipId, t.slotStart),
    byCustomer: index('orders_customer').on(t.customerId, t.createdAt),
  }),
);

export const orderItems = pgTable('order_items', {
  id: id(),
  orgId: orgId(),
  orderId: uuid('order_id').notNull(),
  variantId: uuid('variant_id').notNull(),
  serviceId: uuid('service_id').notNull(),
  nameSnapshot: jsonb('name_snapshot').$type<Record<string, string>>().notNull(),
  qty: integer('qty').notNull(),
  unitPricePaise: integer('unit_price_paise').notNull(),
  commissionPct: numeric('commission_pct', { precision: 5, scale: 2 }).notNull(),
  gstRate: numeric('gst_rate', { precision: 4, scale: 2 }).notNull(),
  isExtra: boolean('is_extra').notNull().default(false),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  removed: boolean('removed').notNull().default(false),
});

export const orderStatusHistory = pgTable('order_status_history', {
  id: id(),
  orgId: orgId(),
  orderId: uuid('order_id').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  actorId: uuid('actor_id'),
  actorKind: text('actor_kind').notNull(),
  note: text('note'),
  createdAt: createdAt(),
});

export const orderAssignments = pgTable('order_assignments', {
  id: id(),
  orgId: orgId(),
  orderId: uuid('order_id').notNull(),
  membershipId: uuid('membership_id').notNull(),
  status: text('status').notNull(), // OFFERED | ACCEPTED | REJECTED | TIMEOUT | MANUAL | WITHDRAWN
  score: numeric('score', { precision: 6, scale: 4 }),
  offeredAt: timestamp('offered_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  respondedAt: timestamp('responded_at', { withTimezone: true }),
});

export const orderOverrides = pgTable('order_overrides', {
  id: id(),
  orgId: orgId(),
  orderId: uuid('order_id').notNull(),
  status: text('status').notNull(), // APPLIED | PENDING_APPROVAL | REJECTED
  changes: jsonb('changes').notNull(),
  before: jsonb('before').notNull(),
  after: jsonb('after'),
  reasonCode: text('reason_code').notNull(),
  note: text('note').notNull(),
  fundedBy: text('funded_by').notNull(), // ORG | VENDOR | SHARED
  requestedBy: uuid('requested_by').notNull(),
  approvedBy: uuid('approved_by'),
  createdAt: createdAt(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
});

export const payments = pgTable('payments', {
  id: id(),
  orgId: orgId(),
  orderId: uuid('order_id').notNull(),
  gatewayPaymentId: text('gateway_payment_id'), // one payment may cover several orders of one cart
  method: text('method').notNull(), // ONLINE | CASH | UPI_TO_VENDOR
  amountPaise: integer('amount_paise').notNull(),
  status: text('status').notNull(), // CAPTURED | REFUNDED
  recordedBy: uuid('recorded_by'),
  createdAt: createdAt(),
}, (t) => ({ once: uniqueIndex('payments_gateway_order').on(t.gatewayPaymentId, t.orderId) }));

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: id(),
    orgId: orgId(),
    journalId: uuid('journal_id').notNull(),
    account: text('account').notNull(),
    debitPaise: integer('debit_paise').notNull().default(0),
    creditPaise: integer('credit_paise').notNull().default(0),
    refType: text('ref_type').notNull(),
    refId: uuid('ref_id').notNull(),
    memo: text('memo'),
    createdAt: createdAt(),
  },
  (t) => ({ byAccount: index('ledger_account').on(t.account, t.createdAt) }),
);

/* ───────────────────────── Leads, audit ───────────────────────── */

export const leads = pgTable('leads', {
  id: id(),
  orgId: orgId(),
  mobile: text('mobile').notNull(),
  name: text('name'),
  lang: text('lang').notNull().default('ta'),
  source: text('source').notNull(), // CALL_ME_BACK | PHONE | MISSED_CALL | COMING_SOON | WHATSAPP
  status: text('status').notNull().default('NEW'), // NEW | CONTACTED | FOLLOW_UP | CONVERTED | LOST
  context: jsonb('context').notNull().default({}),
  photos: jsonb('photos').$type<{ fileKey: string; mime: string }[]>().notNull().default([]), // the customer showed the problem
  followUpAt: timestamp('follow_up_at', { withTimezone: true }),
  orderId: uuid('order_id'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
});

export const auditLogs = pgTable('audit_logs', {
  id: id(),
  orgId: uuid('org_id'),
  actorId: uuid('actor_id'),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id').notNull(),
  before: jsonb('before'),
  after: jsonb('after'),
  reason: text('reason'),
  createdAt: createdAt(),
});

/* ───────────────────────── Vendor papers and job evidence ───────────────────────── */

export const vendorDocuments = pgTable(
  'vendor_documents',
  {
    id: id(),
    orgId: orgId(),
    vendorId: uuid('vendor_id').notNull(),
    type: text('type').notNull(), // SELFIE | AADHAAR | PAN | ADDRESS | CERTIFICATE | POLICE
    fileKey: text('file_key').notNull(),
    mime: text('mime').notNull(),
    status: text('status').notNull().default('PENDING'), // PENDING | APPROVED | REJECTED | REPLACED
    rejectReason: text('reject_reason'),
    expiresOn: text('expires_on'), // yyyy-mm-dd, for papers that run out
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => ({ byVendor: index('vendor_documents_vendor').on(t.vendorId, t.type) }),
);

/** Where a vendor is paid. The UPI id or account number is encrypted; only the last characters are readable. */
export const vendorPayoutAccounts = pgTable('vendor_payout_accounts', {
  vendorId: uuid('vendor_id').primaryKey(),
  orgId: orgId(),
  kind: text('kind').notNull(), // UPI | BANK
  holder: text('holder').notNull(),
  accountEnc: text('account_enc').notNull(),
  ifsc: text('ifsc'),
  hint: text('hint').notNull(), // e.g. XXXX4321
  updatedAt: updatedAt(),
});

export const termsAcceptances = pgTable('terms_acceptances', {
  id: id(),
  userId: uuid('user_id').notNull(),
  document: text('document').notNull(), // VENDOR_AGREEMENT | CUSTOMER_TERMS
  version: text('version').notNull(),
  lang: text('lang').notNull(),
  createdAt: createdAt(),
});

export const orderPhotos = pgTable(
  'order_photos',
  {
    id: id(),
    orgId: orgId(),
    orderId: uuid('order_id').notNull(),
    kind: text('kind').notNull(), // BEFORE | PROGRESS | AFTER
    fileKey: text('file_key').notNull(),
    mime: text('mime').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    metersFromAddress: integer('meters_from_address').notNull(),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    uploadedBy: uuid('uploaded_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({ byOrder: index('order_photos_order').on(t.orderId, t.kind) }),
);

/* ───────────────────────── Money moved by people ───────────────────────── */

/** Money that staff paid or received outside the app (bank, UPI, cash) and recorded here with its reference. */
export const moneyTransfers = pgTable(
  'money_transfers',
  {
    id: uuid('id').primaryKey(), // chosen by the client, so sending the same form twice records it once
    orgId: orgId(),
    party: text('party').notNull(), // VENDOR | CUSTOMER | HQ
    direction: text('direction').notNull(), // OUT = the org paid | IN = the org received
    membershipId: uuid('membership_id'),
    orderId: uuid('order_id'),
    amountPaise: integer('amount_paise').notNull(),
    method: text('method').notNull(), // UPI | BANK | CASH
    reference: text('reference'), // UTR
    gatewayPaymentId: text('gateway_payment_id'), // method GATEWAY: the Razorpay payment that is refunded
    paidOn: text('paid_on').notNull(), // yyyy-mm-dd, Indian date
    note: text('note'),
    status: text('status').notNull(), // WAITING (HQ must confirm) | SENDING (Razorpay has not answered) | DONE | REJECTED | REVERSED
    journalId: uuid('journal_id'),
    createdBy: uuid('created_by').notNull(),
    decidedBy: uuid('decided_by'),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => ({
    ix: index('money_transfers_org').on(t.orgId, t.createdAt),
    // One bank reference can be used once per branch
    ref: uniqueIndex('money_transfers_reference').on(t.orgId, t.party, t.reference).where(sql`status in ('WAITING','DONE') and reference is not null`),
  }),
);

/* ───────────────────────── After the job: bills, ratings, complaints ───────────────────────── */

export const invoiceCounters = pgTable(
  'invoice_counters',
  { orgId: orgId(), series: text('series').notNull(), seq: integer('seq').notNull().default(0) },
  (t) => ({ pk: primaryKey({ columns: [t.orgId, t.series] }) }),
);

/** A bill as it was issued. Never changed: a later change in amount issues a credit or debit note. */
export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    orgId: orgId(),
    orderId: uuid('order_id').notNull(),
    kind: text('kind').notNull(), // INVOICE | RECEIPT (branch without GSTIN) | CREDIT_NOTE | DEBIT_NOTE
    number: text('number').notNull(),
    totalPaise: integer('total_paise').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({ no: uniqueIndex('invoices_number').on(t.orgId, t.number), byOrder: index('invoices_order').on(t.orderId) }),
);

export const ratings = pgTable(
  'ratings',
  {
    orderId: uuid('order_id').primaryKey(), // one per job
    orgId: orgId(),
    membershipId: uuid('membership_id').notNull(),
    stars: smallint('stars').notNull(),
    tags: text('tags').array().notNull().default([]),
    comment: text('comment'),
    createdAt: createdAt(),
  },
  (t) => ({ byVendor: index('ratings_vendor').on(t.membershipId, t.createdAt) }),
);

export const complaints = pgTable(
  'complaints',
  {
    id: id(),
    orgId: orgId(),
    orderId: uuid('order_id').notNull(),
    kind: text('kind').notNull(),
    urgent: boolean('urgent').notNull(),
    text: text('text'),
    status: text('status').notNull().default('OPEN'), // OPEN | IN_PROGRESS | RESOLVED
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    photos: jsonb('photos').$type<{ fileKey: string; mime: string }[]>().notNull().default([]),
    notes: jsonb('notes').$type<{ at: string; by: string | null; text: string }[]>().notNull().default([]),
    resolution: text('resolution'), // the customer reads this
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    byOrg: index('complaints_org').on(t.orgId, t.status, t.dueAt),
    oneOpen: uniqueIndex('complaints_one_open').on(t.orderId).where(sql`status <> 'RESOLVED'`),
  }),
);

/* ───────────────────────── Outside services ───────────────────────── */

/** Phones that get push messages. A token belongs to whoever logged in last on that phone. */
export const pushDevices = pgTable(
  'push_devices',
  {
    token: text('token').primaryKey(),
    userId: uuid('user_id').notNull(),
    deviceId: text('device_id').notNull(),
    platform: text('platform').notNull(), // android | ios
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ byUser: index('push_devices_user').on(t.userId) }),
);

/** Each Razorpay order we opened, so a payment always finds its booking. */
export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    gatewayOrderId: text('gateway_order_id').primaryKey(),
    orgId: orgId(),
    orderId: uuid('order_id').notNull(),
    amountPaise: integer('amount_paise').notNull(),
  groupId: uuid('group_id'), // pays all open orders of one cart
    createdAt: createdAt(),
  },
  (t) => ({ byOrder: index('payment_attempts_order').on(t.orderId) }),
);

/** "I got the money", said by a vendor. Counts as a payment only when the customer (or the office for them) agrees. */
export const paymentClaims = pgTable(
  'payment_claims',
  {
    id: id(),
    orgId: orgId(),
    orderId: uuid('order_id').notNull(),
    method: text('method').notNull(), // CASH | UPI_TO_VENDOR
    amountPaise: integer('amount_paise').notNull(),
    status: text('status').notNull().default('WAITING'), // WAITING | CONFIRMED | DENIED | REPLACED (paid online meanwhile)
    claimedBy: uuid('claimed_by').notNull(),
    decidedBy: uuid('decided_by'),
    decidedKind: text('decided_kind'), // CUSTOMER | STAFF | SYSTEM
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => ({ byOrder: index('payment_claims_order').on(t.orderId) }),
);

/** Words between customer and vendor about one job. The office can read them. */
export const orderMessages = pgTable(
  'order_messages',
  {
    id: id(),
    orgId: orgId(),
    orderId: uuid('order_id').notNull(),
    /** The vendor of that moment: someone who takes the job over does not read the earlier talk. */
    membershipId: uuid('membership_id').notNull(),
    fromUserId: uuid('from_user_id').notNull(),
    side: text('side').notNull(), // CUSTOMER | VENDOR
    preset: text('preset'),
    body: text('body'),
    lang: text('lang').notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => ({ byOrder: index('order_messages_order').on(t.orderId, t.createdAt) }),
);

/** Calls connected through our number. Neither side ever sees the other's number. */
export const callLogs = pgTable(
  'call_logs',
  {
    id: id(),
    orgId: orgId(),
    orderId: uuid('order_id'),
    leadId: uuid('lead_id'),
    byUserId: uuid('by_user_id').notNull(),
    byKind: text('by_kind').notNull(), // CUSTOMER | VENDOR | STAFF
    toKind: text('to_kind').notNull(),
    providerSid: text('provider_sid'),
    status: text('status').notNull(), // STARTED | COMPLETED | NO_ANSWER | FAILED
    seconds: integer('seconds'),
    createdAt: createdAt(),
  },
  (t) => ({ byOrder: index('call_logs_order').on(t.orderId, t.createdAt) }),
);
