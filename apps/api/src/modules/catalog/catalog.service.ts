import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DbService, Tx } from '../../db/db.service';
import { categories, orgVariantPrices, services, subcategories, translations, variants } from '../../db/schema';
import { notFound } from '../../core/errors';

type Entity = 'category' | 'subcategory' | 'service' | 'variant';

/** The org's local price counts only inside HQ's min/max; otherwise HQ's base price. Shown price = charged price. */
export function effectivePrice(
  v: { basePricePaise: number; minPricePaise: number; maxPricePaise: number },
  op: { pricePaise: number } | null | undefined,
): number {
  return op && op.pricePaise >= v.minPricePaise && op.pricePaise <= v.maxPricePaise ? op.pricePaise : v.basePricePaise;
}

/** Read side of the master catalog, translated, with each org's local price and on/off state. */
@Injectable()
export class CatalogService {
  constructor(private readonly db: DbService) {}

  /** Names for many entities in one language, falling back to English. */
  async names(tx: Tx, entity: Entity, ids: string[], lang: string): Promise<Map<string, Record<string, string>>> {
    const out = new Map<string, Record<string, string>>();
    if (!ids.length) return out;
    const rows = await tx
      .select()
      .from(translations)
      .where(and(eq(translations.entity, entity), inArray(translations.entityId, ids), inArray(translations.lang, [lang, 'en'])));
    for (const id of ids) {
      const mine = rows.filter((r) => r.entityId === id);
      const pick = (field: string) => mine.find((r) => r.field === field && r.lang === lang)?.text ?? mine.find((r) => r.field === field && r.lang === 'en')?.text ?? '';
      out.set(id, { name: pick('name'), description: pick('description') });
    }
    return out;
  }

  /** All languages of an entity's name, for order snapshots (each party reads the order in their own language). */
  async allNames(tx: Tx, entity: Entity, id: string): Promise<Record<string, string>> {
    const rows = await tx
      .select()
      .from(translations)
      .where(and(eq(translations.entity, entity), eq(translations.entityId, id), eq(translations.field, 'name')));
    return Object.fromEntries(rows.map((r) => [r.lang, r.text]));
  }

  async categories(orgId: string, lang: string) {
    return this.db.tx(async (tx) => {
      const rows = await tx.select().from(categories).where(eq(categories.active, true)).orderBy(asc(categories.sort));
      const names = await this.names(tx, 'category', rows.map((r) => r.id), lang);
      return rows.map((r) => ({ id: r.id, code: r.code, ...names.get(r.id) }));
    }, [orgId]);
  }

  /**
   * The whole catalog for an org in one call, so the app can browse and search instantly, even on a slow network.
   * `search` holds the names in every language plus everyday words ("fan odala"), for text and voice search.
   */
  async tree(orgId: string, lang: string) {
    return this.db.tx(async (tx) => {
      const cats = await tx.select().from(categories).where(eq(categories.active, true)).orderBy(asc(categories.sort));
      const subs = await tx.select().from(subcategories).where(eq(subcategories.active, true)).orderBy(asc(subcategories.sort));
      const svcs = await tx.select().from(services).where(eq(services.active, true)).orderBy(asc(services.sort));
      const vars = await tx
        .select({ v: variants, op: orgVariantPrices })
        .from(variants)
        .leftJoin(orgVariantPrices, and(eq(orgVariantPrices.variantId, variants.id), eq(orgVariantPrices.orgId, orgId)))
        .where(eq(variants.active, true))
        .orderBy(asc(variants.sort));
      const texts = await tx.select().from(translations);
      const byId = new Map<string, typeof texts>();
      for (const t of texts) byId.set(t.entityId, [...(byId.get(t.entityId) ?? []), t]);
      const text = (id: string, field: string) => {
        const mine = (byId.get(id) ?? []).filter((t) => t.field === field);
        return mine.find((t) => t.lang === lang)?.text ?? mine.find((t) => t.lang === 'en')?.text ?? '';
      };
      const search = (id: string) => (byId.get(id) ?? []).filter((t) => t.field === 'name' || t.field === 'keywords').map((t) => t.text).join(' ');

      return cats
        .map((c) => ({
          id: c.id,
          code: c.code,
          name: text(c.id, 'name'),
          subcategories: subs
            .filter((s) => s.categoryId === c.id)
            .map((s) => ({
              id: s.id,
              code: s.code,
              name: text(s.id, 'name'),
              services: svcs
                .filter((v) => v.subcategoryId === s.id)
                .map((sv) => {
                  const mine = vars.filter((r) => r.v.serviceId === sv.id && r.op?.active !== false);
                  return {
                    id: sv.id,
                    code: sv.code,
                    name: text(sv.id, 'name'),
                    search: [search(sv.id), search(s.id), ...mine.map((r) => search(r.v.id))].join(' ').toLowerCase(),
                    variants: mine.map((r) => ({
                      id: r.v.id,
                      code: r.v.code,
                      name: text(r.v.id, 'name'),
                      pricePaise: effectivePrice(r.v, r.op),
                      durationMin: r.v.durationMin,
                      warrantyDays: r.v.warrantyDays,
                    })),
                  };
                })
                .filter((sv) => sv.variants.length > 0),
            }))
            .filter((s) => s.services.length > 0),
        }))
        .filter((c) => c.subcategories.length > 0);
    }, [orgId]);
  }

  async subcategories(categoryId: string, orgId: string, lang: string) {
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select()
        .from(subcategories)
        .where(and(eq(subcategories.categoryId, categoryId), eq(subcategories.active, true)))
        .orderBy(asc(subcategories.sort));
      const names = await this.names(tx, 'subcategory', rows.map((r) => r.id), lang);
      return rows.map((r) => ({ id: r.id, code: r.code, ...names.get(r.id) }));
    }, [orgId]);
  }

  async services(subcategoryId: string, orgId: string, lang: string) {
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select()
        .from(services)
        .where(and(eq(services.subcategoryId, subcategoryId), eq(services.active, true)))
        .orderBy(asc(services.sort));
      const names = await this.names(tx, 'service', rows.map((r) => r.id), lang);
      const withPrices = await Promise.all(
        rows.map(async (s) => {
          const vs = await this.variantsWithPrice(tx, s.id, orgId, lang);
          return { id: s.id, code: s.code, ...names.get(s.id), startingPricePaise: vs.length ? Math.min(...vs.map((v) => v.pricePaise)) : null };
        }),
      );
      return withPrices.filter((s) => s.startingPricePaise !== null);
    }, [orgId]);
  }

  /** Service detail: the variant price list (ceiling fan, wall fan, exhaust fan…) for this org. */
  async service(serviceId: string, orgId: string, lang: string) {
    return this.db.tx(async (tx) => {
      const [s] = await tx.select().from(services).where(eq(services.id, serviceId));
      if (!s) throw notFound('Service');
      const names = await this.names(tx, 'service', [s.id], lang);
      return { id: s.id, code: s.code, ...names.get(s.id), variants: await this.variantsWithPrice(tx, s.id, orgId, lang) };
    }, [orgId]);
  }

  /** Variants with the org's local price (if set and active) or HQ's base price; variants the org switched off are hidden. */
  async variantsWithPrice(tx: Tx, serviceId: string, orgId: string, lang: string) {
    const vs = await tx
      .select({ v: variants, op: orgVariantPrices })
      .from(variants)
      .leftJoin(orgVariantPrices, and(eq(orgVariantPrices.variantId, variants.id), eq(orgVariantPrices.orgId, orgId)))
      .where(and(eq(variants.serviceId, serviceId), eq(variants.active, true)))
      .orderBy(asc(variants.sort));
    const names = await this.names(tx, 'variant', vs.map((r) => r.v.id), lang);
    return vs
      .filter((r) => r.op?.active !== false)
      .map((r) => ({
        id: r.v.id,
        code: r.v.code,
        ...names.get(r.v.id),
        pricePaise: effectivePrice(r.v, r.op),
        unit: r.v.unit,
        durationMin: r.v.durationMin,
        warrantyDays: r.v.warrantyDays,
      }));
  }
}
