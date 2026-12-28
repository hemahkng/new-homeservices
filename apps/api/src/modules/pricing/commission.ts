import { CommissionRule } from '@hs/shared';

export interface RuleRow {
  orgId: string | null;
  scopeType: string; // DEFAULT | CATEGORY | SUBCATEGORY | SERVICE | VARIANT | MEMBERSHIP | TIER
  scopeId: string | null;
  type: string;
  value: string | number;
  minPaise: number | null;
  maxPaise: number | null;
}

export interface CommissionTarget {
  orgId: string;
  variantId: string;
  serviceId: string;
  subcategoryId: string;
  categoryId: string;
  membershipId?: string | null;
  tier?: string | null;
}

/**
 * First match wins:
 * membership → variant → service → subcategory → category → vendor tier → org default → HQ default.
 * At each catalog level an org rule beats an HQ rule.
 */
export function resolveCommission(rules: RuleRow[], t: CommissionTarget): CommissionRule & { source: string } {
  const pick = (scopeType: string, scopeId: string | null | undefined, orgFirst = true) => {
    if (scopeType !== 'DEFAULT' && !scopeId) return undefined;
    const match = (org: string | null) => rules.find((r) => r.scopeType === scopeType && r.orgId === org && (scopeType === 'DEFAULT' || r.scopeId === scopeId));
    return orgFirst ? match(t.orgId) ?? match(null) : match(t.orgId);
  };
  const chain: [string, string | null | undefined][] = [
    ['MEMBERSHIP', t.membershipId],
    ['VARIANT', t.variantId],
    ['SERVICE', t.serviceId],
    ['SUBCATEGORY', t.subcategoryId],
    ['CATEGORY', t.categoryId],
    ['TIER', t.tier],
    ['DEFAULT', null],
  ];
  for (const [scope, id] of chain) {
    const r = pick(scope, id);
    if (r) {
      return {
        type: r.type === 'FLAT' ? 'FLAT' : 'PERCENT',
        value: Number(r.value),
        minPaise: r.minPaise,
        maxPaise: r.maxPaise,
        source: `${scope}${r.orgId ? ':org' : ':hq'}`,
      };
    }
  }
  return { type: 'PERCENT', value: 20, source: 'FALLBACK' };
}
