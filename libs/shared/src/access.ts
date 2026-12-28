/** Role keys, permission keys and feature keys shared by the API and the apps. */

export type UserKind = 'CUSTOMER' | 'VENDOR' | 'STAFF';

export const ROLE_KEYS = [
  'HQ_SUPER_ADMIN',
  'HQ_FINANCE',
  'HQ_OPS',
  'ORG_ADMIN',
  'ORG_FINANCE',
  'ORG_EXECUTIVE',
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const PERMISSIONS = {
  ORDER_VIEW: 'order.view',
  ORDER_CREATE: 'order.create',
  ORDER_ASSIGN: 'order.assign',
  ORDER_CANCEL: 'order.cancel',
  ORDER_OVERRIDE: 'order.override',
  ORDER_OVERRIDE_REQUEST: 'order.override.request',
  ORDER_OVERRIDE_APPROVE: 'order.override.approve',
  ORDER_OVERRIDE_COMMISSION: 'order.override.commission',
  LEAD_MANAGE: 'lead.manage',
  COMPLAINT_MANAGE: 'complaint.manage',
  VENDOR_VIEW: 'vendor.view',
  VENDOR_KYC_APPROVE: 'vendor.kyc.approve',
  CATALOG_MANAGE: 'catalog.manage',
  CATALOG_PRICE_LOCAL: 'catalog.price.local',
  FEATURE_EDIT: 'feature.edit',
  FEATURE_EDIT_ALLOWED: 'feature.edit.allowed',
  ORG_MANAGE: 'org.manage',
  ORG_STATUS: 'org.status',
  PII_VIEW: 'pii.view',
  FINANCE_VIEW: 'finance.view',
  FINANCE_MANAGE: 'finance.manage',
  FINANCE_SETTLE: 'finance.settle',
  STAFF_MANAGE: 'staff.manage',
  AUDIT_VIEW: 'audit.view',
} as const;
export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS] | '*';

export const ROLE_PERMISSIONS: Record<RoleKey, Permission[]> = {
  HQ_SUPER_ADMIN: ['*'],
  HQ_FINANCE: ['order.view', 'finance.view', 'finance.manage', 'finance.settle', 'pii.view', 'order.override.approve'],
  HQ_OPS: ['order.view', 'order.assign', 'order.cancel', 'vendor.view', 'lead.manage', 'complaint.manage', 'org.status'],
  ORG_ADMIN: [
    'order.view',
    'order.create',
    'order.assign',
    'order.cancel',
    'order.override',
    'order.override.approve',
    'lead.manage',
    'complaint.manage',
    'vendor.view',
    'vendor.kyc.approve',
    'catalog.price.local',
    'feature.edit.allowed',
    'pii.view',
    'finance.view',
    'finance.manage',
    'staff.manage',
    'audit.view',
  ],
  ORG_FINANCE: ['order.view', 'finance.view', 'finance.manage'],
  ORG_EXECUTIVE: ['order.view', 'order.create', 'order.assign', 'order.cancel', 'order.override.request', 'lead.manage', 'complaint.manage', 'vendor.view'],
};

/** What a set of roles allows, for one org or for any. The panel hides what this refuses; the API enforces it. */
export function rolesAllow(roles: { roleKey: RoleKey; orgId: string | null }[], perm: Permission, orgId?: string | null): boolean {
  return roles.some((r) => {
    if (orgId && r.orgId !== null && r.orgId !== orgId) return false;
    const perms = ROLE_PERMISSIONS[r.roleKey] ?? [];
    return perms.includes('*') || perms.includes(perm);
  });
}

export const FEATURES = {
  CART_SPLIT: 'CART_SPLIT',
  MULTI_DAY: 'MULTI_DAY',
  NO_SHOW: 'NO_SHOW',
  CANCEL_FEE: 'CANCEL_FEE',
  GEO_PHOTOS: 'GEO_PHOTOS',
  CASH_PAYMENT: 'CASH_PAYMENT',
  ORDER_OVERRIDE: 'ORDER_OVERRIDE',
  ASSIGNMENT: 'ASSIGNMENT',
  CALLS: 'CALLS',
  CHAT: 'CHAT',
  TRAVEL_MODE: 'TRAVEL_MODE',
  COUPONS: 'COUPONS',
  TDS: 'TDS',
} as const;
export type FeatureKey = (typeof FEATURES)[keyof typeof FEATURES];

export const SUPPORTED_LANGS = ['ta', 'te', 'kn', 'ml', 'hi', 'en'] as const;
export type Lang = (typeof SUPPORTED_LANGS)[number];
