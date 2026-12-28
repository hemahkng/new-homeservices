import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { commissionFor, splitInclusiveGst } from '@hs/shared';
import { Tx } from '../../db/db.service';
import { categories, commissionRules, orgVariantPrices, services, subcategories, variants, QuoteLine } from '../../db/schema';
import { CatalogService, effectivePrice } from '../catalog/catalog.service';
import { badRequest } from '../../core/errors';
import { resolveCommission, RuleRow } from './commission';

export interface PriceItem {
  variantId: string;
  qty: number;
}

/**
 * Prices are GST-inclusive. The org's local price is used only if it lies inside HQ's min/max for the variant.
 * Commission is resolved per line and frozen on the order line at booking.
 */
@Injectable()
export class PricingService {
  constructor(private readonly catalog: CatalogService) {}

  async priceLines(tx: Tx, orgId: string, items: PriceItem[], membershipId?: string | null, tier?: string | null, booked = false): Promise<QuoteLine[]> {
    if (!items.length) throw badRequest('EMPTY_CART', 'Add at least one service');
    const ids = [...new Set(items.map((i) => i.variantId))];
    const rows = await tx
      .select({ v: variants, s: services, sub: subcategories, cat: categories, op: orgVariantPrices })
      .from(variants)
      .innerJoin(services, eq(services.id, variants.serviceId))
      .innerJoin(subcategories, eq(subcategories.id, services.subcategoryId))
      .innerJoin(categories, eq(categories.id, subcategories.categoryId))
      .leftJoin(orgVariantPrices, and(eq(orgVariantPrices.variantId, variants.id), eq(orgVariantPrices.orgId, orgId)))
      .where(inArray(variants.id, ids));
    const rules = (await tx
      .select()
      .from(commissionRules)
      .where(or(eq(commissionRules.orgId, orgId), isNull(commissionRules.orgId)))) as RuleRow[];

    const lines: QuoteLine[] = [];
    for (const item of items) {
      const r = rows.find((x) => x.v.id === item.variantId);
      // What is already booked is still done after HQ or the branch stops selling it
      const sold = r && r.v.active && r.s.active && r.sub.active && r.cat.active && r.op?.active !== false;
      if (!r || !(sold || booked)) {
        throw badRequest('SERVICE_UNAVAILABLE', 'A selected service is not available here', { variantId: item.variantId });
      }
      if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 50) throw badRequest('INVALID_QTY', 'Quantity must be between 1 and 50');
      const unit = effectivePrice(r.v, r.op);
      const linePaise = unit * item.qty;
      const gstRate = Number(r.v.gstRate);
      const { taxable, tax } = splitInclusiveGst(linePaise, gstRate);
      const rule = resolveCommission(rules, {
        orgId,
        variantId: r.v.id,
        serviceId: r.s.id,
        subcategoryId: r.sub.id,
        categoryId: r.sub.categoryId,
        membershipId,
        tier,
      });
      const commissionPaise = commissionFor(linePaise, item.qty, rule);
      const commissionPct = linePaise ? Math.round((commissionPaise / linePaise) * 10000) / 100 : 0;
      lines.push({
        variantId: r.v.id,
        serviceId: r.s.id,
        qty: item.qty,
        unitPricePaise: unit,
        linePaise,
        gstRate,
        taxablePaise: taxable,
        taxPaise: tax,
        commissionPct,
        commissionPaise,
        durationMin: r.v.durationMin * item.qty,
        name: await this.catalog.allNames(tx, 'variant', r.v.id),
      });
    }
    return lines;
  }
}
