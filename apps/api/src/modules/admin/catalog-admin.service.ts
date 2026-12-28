import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { SUPPORTED_LANGS } from '@hs/shared';
import { AuditService } from '../../core/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { RequestContext } from '../../core/request-context';
import { DbService, Tx } from '../../db/db.service';
import { categories, commissionRules, orgAgreements, orgs, orgVariantPrices, services, subcategories, translations, variants, vendorMemberships, vendorSkills } from '../../db/schema';

export type Level = 'category' | 'subcategory' | 'service' | 'variant';
export interface VariantFields {
  basePricePaise: number;
  minPricePaise: number;
  maxPricePaise: number;
  durationMin: number;
  warrantyDays: number;
  gstRate: number;
}
export interface NodeInput {
  names: Record<string, string>;
  keywords?: string;
  active?: boolean;
  variant?: VariantFields;
}
const TABLES = { category: categories, subcategory: subcategories, service: services, variant: variants } as const;
const PARENT = { category: null, subcategory: 'category', service: 'subcategory', variant: 'service' } as const;

/** Head office's master catalog and commission rules. Nothing is deleted: old orders still point to it. */
@Injectable()
export class CatalogAdminService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private assertHq(): void {
    if (!RequestContext.current().hasHqPerm('catalog.manage')) throw forbidden('HQ_ONLY', 'Only HQ can change the service list');
  }

  /** Everything, switched off items too, with names in every language and how many vendors can do each service. */
  async tree() {
    this.assertHq();
    return this.db.system(async (tx) => {
      const [cats, subs, svcs, vars, texts, skills] = [
        await tx.select().from(categories).orderBy(asc(categories.sort), asc(categories.code)),
        await tx.select().from(subcategories).orderBy(asc(subcategories.sort), asc(subcategories.code)),
        await tx.select().from(services).orderBy(asc(services.sort), asc(services.code)),
        await tx.select().from(variants).orderBy(asc(variants.sort), asc(variants.code)),
        await tx.select().from(translations).where(inArray(translations.entity, Object.keys(TABLES))),
        await tx
          .select({ serviceId: vendorSkills.serviceId, n: sql<number>`count(*)::int` })
          .from(vendorSkills)
          .innerJoin(vendorMemberships, eq(vendorMemberships.id, vendorSkills.membershipId))
          .where(and(eq(vendorSkills.approved, true), eq(vendorMemberships.status, 'ACTIVE')))
          .groupBy(vendorSkills.serviceId),
      ];
      const base = (r: { id: string; code: string; active: boolean }) => ({
        id: r.id,
        code: r.code,
        active: r.active,
        names: Object.fromEntries(texts.filter((t) => t.entityId === r.id && t.field === 'name').map((t) => [t.lang, t.text])),
      });
      return cats.map((c) => ({
        ...base(c),
        children: subs.filter((s) => s.categoryId === c.id).map((s) => ({
          ...base(s),
          children: svcs.filter((v) => v.subcategoryId === s.id).map((v) => ({
            ...base(v),
            keywords: texts.find((t) => t.entityId === v.id && t.field === 'keywords')?.text ?? '',
            vendors: skills.find((k) => k.serviceId === v.id)?.n ?? 0,
            children: vars.filter((x) => x.serviceId === v.id).map((x) => ({
              ...base(x),
              variant: { basePricePaise: x.basePricePaise, minPricePaise: x.minPricePaise, maxPricePaise: x.maxPricePaise, durationMin: x.durationMin, warrantyDays: x.warrantyDays, gstRate: Number(x.gstRate) },
            })),
          })),
        })),
      }));
    });
  }

  async create(level: Level, parentId: string | undefined, input: NodeInput) {
    this.assertHq();
    this.check(level, input, true);
    return this.db.system(async (tx) => {
      const parent = PARENT[level];
      if (parent) {
        const p = TABLES[parent];
        const [found] = parentId ? await tx.select({ id: p.id }).from(p).where(eq(p.id, parentId)) : [];
        if (!found) throw notFound('Parent');
      }
      const code = await this.freeCode(tx, level, input.names.en);
      const t = TABLES[level];
      const [{ last }] = await tx.select({ last: sql<number>`coalesce(max(${t.sort}), 0)::int` }).from(t);
      const row = { code, sort: last + 1, active: input.active ?? true };
      const [made] =
        level === 'category' ? await tx.insert(categories).values(row).returning({ id: categories.id })
        : level === 'subcategory' ? await tx.insert(subcategories).values({ ...row, categoryId: parentId! }).returning({ id: subcategories.id })
        : level === 'service' ? await tx.insert(services).values({ ...row, subcategoryId: parentId! }).returning({ id: services.id })
        : await tx.insert(variants).values({ ...row, serviceId: parentId!, ...this.fields(input.variant!) }).returning({ id: variants.id });
      await this.texts(tx, level, made.id, input);
      await this.audit.write(tx, { orgId: null, action: 'CATALOG_ADDED', entity: level, entityId: made.id, after: { name: input.names.en, code } });
      return { id: made.id, code };
    });
  }

  async update(level: Level, id: string, input: NodeInput) {
    this.assertHq();
    this.check(level, input, false);
    return this.db.system(async (tx) => {
      const t = TABLES[level];
      const [before] = await tx.select().from(t).where(eq(t.id, id));
      if (!before) throw notFound('Service');
      if (input.active !== undefined) await tx.update(t).set({ active: input.active }).where(eq(t.id, id));
      if (level === 'variant' && input.variant) await tx.update(variants).set(this.fields(input.variant)).where(eq(variants.id, id));
      await this.texts(tx, level, id, input);
      const b = before as typeof variants.$inferSelect;
      await this.audit.write(tx, {
        orgId: null, action: 'CATALOG_CHANGED', entity: level, entityId: id,
        before: { active: b.active, basePricePaise: b.basePricePaise },
        after: { name: input.names.en, active: input.active ?? b.active, basePricePaise: input.variant?.basePricePaise },
      });
      // Branch prices that fall outside new limits are ignored by the price rule; tell HQ how many
      const [{ n }] = level === 'variant' && input.variant
        ? await tx.select({ n: sql<number>`count(*)::int` }).from(orgVariantPrices).where(and(eq(orgVariantPrices.variantId, id), sql`not ${orgVariantPrices.pricePaise} between ${input.variant.minPricePaise} and ${input.variant.maxPricePaise}`))
        : [{ n: 0 }];
      return { id, branchPricesOutside: n };
    });
  }

  private check(level: Level, input: NodeInput, creating: boolean): void {
    if (!input.names.en?.trim()) throw badRequest('NAME_REQUIRED', 'Enter the name in English');
    for (const [lang, text] of Object.entries(input.names)) {
      if (!(SUPPORTED_LANGS as readonly string[]).includes(lang) || typeof text !== 'string' || text.length > 80) throw badRequest('NAME_REQUIRED', 'Check the names');
    }
    if (level !== 'variant') return;
    const v = input.variant;
    if (!v) {
      if (creating) throw badRequest('INVALID_AMOUNT', 'Enter the price');
      return;
    }
    if (!(v.minPricePaise > 0 && v.minPricePaise <= v.basePricePaise && v.basePricePaise <= v.maxPricePaise)) throw badRequest('PRICE_ORDER', 'The price must be between the lowest and the highest price');
  }

  private fields(v: VariantFields) {
    return { basePricePaise: v.basePricePaise, minPricePaise: v.minPricePaise, maxPricePaise: v.maxPricePaise, durationMin: v.durationMin, warrantyDays: v.warrantyDays, gstRate: String(v.gstRate) };
  }

  private async texts(tx: Tx, entity: Level, entityId: string, input: NodeInput): Promise<void> {
    const mine = and(eq(translations.entity, entity), eq(translations.entityId, entityId));
    const rows = Object.entries(input.names).filter(([, t]) => t.trim()).map(([lang, t]) => ({ entity: entity as string, entityId, field: 'name', lang, text: t.trim() }));
    await tx.delete(translations).where(and(mine, eq(translations.field, 'name'), notInArray(translations.lang, rows.map((r) => r.lang))));
    if (entity === 'service' && input.keywords !== undefined) {
      await tx.delete(translations).where(and(mine, eq(translations.field, 'keywords')));
      if (input.keywords.trim()) rows.push({ entity, entityId, field: 'keywords', lang: 'xx', text: input.keywords.trim() });
    }
    await tx.insert(translations).values(rows).onConflictDoUpdate({ target: [translations.entity, translations.entityId, translations.field, translations.lang], set: { text: sql`excluded.text` } });
  }

  /** "Wall painting" → wall-painting; the drawing in the apps is chosen by this code. */
  private async freeCode(tx: Tx, level: Level, name: string): Promise<string> {
    const t = TABLES[level];
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || level;
    const used = new Set((await tx.select({ code: t.code }).from(t)).map((r) => r.code));
    for (let n = 1; ; n++) {
      const code = n === 1 ? base : `${base}-${n}`;
      if (!used.has(code)) return code;
    }
  }

  /* ───────────── commission ───────────── */

  async rules() {
    this.assertHq();
    return this.db.system(async (tx) => {
      const rows = await tx.select({ r: commissionRules, org: orgs.name }).from(commissionRules).leftJoin(orgs, eq(orgs.id, commissionRules.orgId));
      const names = await tx.select().from(translations).where(and(eq(translations.field, 'name'), eq(translations.lang, 'en')));
      return rows.map(({ r, org }) => ({ id: r.id, orgId: r.orgId, org, scopeType: r.scopeType, scopeId: r.scopeId, name: names.find((n) => n.entityId === r.scopeId)?.text ?? r.scopeId, type: r.type, value: Number(r.value) }));
    });
  }

  /** One rule per place: saving again replaces it. New bookings only; booked orders keep the commission they were booked with. */
  async setRule(p: { orgId: string | null; scopeType: 'DEFAULT' | 'CATEGORY' | 'SUBCATEGORY' | 'SERVICE' | 'VARIANT'; scopeId: string | null; type: 'PERCENT' | 'FLAT'; value: number }) {
    this.assertHq();
    if (p.type === 'PERCENT' && p.value > 100) throw badRequest('INVALID_PCT', 'Commission cannot be more than 100%');
    return this.db.system(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('commission_rules'))`);
      const scopeId = p.scopeType === 'DEFAULT' ? null : p.scopeId;
      if (p.scopeType !== 'DEFAULT') {
        const t = TABLES[p.scopeType.toLowerCase() as Level];
        const [found] = scopeId ? await tx.select({ id: t.id }).from(t).where(eq(t.id, scopeId)) : [];
        if (!found) throw notFound('Service');
      }
      if (p.orgId) {
        const [o] = await tx.select().from(orgs).where(eq(orgs.id, p.orgId));
        if (!o) throw notFound('Branch');
      }
      // A branch that pays HQ a part of all sales must earn at least that much, or it loses on every job
      if (p.type === 'PERCENT') {
        const ags = await tx.select().from(orgAgreements).orderBy(asc(orgAgreements.validFrom));
        const now = new Map(ags.map((a) => [a.orgId, a])); // the last one per branch wins
        const worst = [...now.values()].filter((a) => a.shareModel === 'GMV_SHARE' && (!p.orgId || a.orgId === p.orgId)).map((a) => Number(a.sharePct));
        if (worst.some((s) => s > p.value)) throw conflict('BELOW_HQ_SHARE', `A branch pays head office ${Math.max(...worst)}% of sales; the commission cannot be lower`, { minPct: Math.max(...worst) });
      }
      const place = and(
        p.orgId ? eq(commissionRules.orgId, p.orgId) : isNull(commissionRules.orgId),
        eq(commissionRules.scopeType, p.scopeType),
        scopeId ? eq(commissionRules.scopeId, scopeId) : isNull(commissionRules.scopeId),
      );
      const old = await tx.delete(commissionRules).where(place).returning();
      const [r] = await tx.insert(commissionRules).values({ orgId: p.orgId, scopeType: p.scopeType, scopeId, type: p.type, value: String(p.value) }).returning();
      await this.audit.write(tx, { orgId: p.orgId, action: 'COMMISSION_CHANGED', entity: 'commission', entityId: r.id, before: old[0] ? { type: old[0].type, value: Number(old[0].value) } : null, after: { scopeType: p.scopeType, type: p.type, value: p.value } });
      return { id: r.id };
    });
  }

  async removeRule(id: string) {
    this.assertHq();
    return this.db.system(async (tx) => {
      const [r] = await tx.select().from(commissionRules).where(eq(commissionRules.id, id));
      if (!r) throw notFound('Rule');
      if (r.scopeType === 'DEFAULT' && !r.orgId) throw conflict('DEFAULT_NEEDED', 'The general commission can be changed but not removed');
      await tx.delete(commissionRules).where(eq(commissionRules.id, id));
      await this.audit.write(tx, { orgId: r.orgId, action: 'COMMISSION_CHANGED', entity: 'commission', entityId: id, before: { type: r.type, value: Number(r.value) }, after: null });
      return { ok: true };
    });
  }
}
