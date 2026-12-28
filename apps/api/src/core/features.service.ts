import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lte, or } from 'drizzle-orm';
import { FeatureKey } from '@hs/shared';
import { DbService, Tx } from '../db/db.service';
import { featureSettings } from '../db/schema';
import { RedisService } from './redis.service';
import { AuditService } from './audit.service';
import { RequestContext } from './request-context';
import { badRequest, forbidden } from './errors';

export interface ResolvedFeature<C = Record<string, any>> {
  key: FeatureKey;
  enabled: boolean;
  config: C;
  orgEditable: Record<string, { min?: number; max?: number }>;
}

const CACHE_SECONDS = 60;

/** Below these a setting would quietly stop assignment from working. */
const LOWEST: Record<string, number> = { acceptSeconds: 15, maxOffers: 1 };

/**
 * Feature switches: a global default per feature, overridden per org by HQ.
 * Org admins may change only the config keys HQ marked as editable, within HQ's limits.
 */
@Injectable()
export class FeaturesService {
  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
  ) {}

  async get<C = Record<string, any>>(key: FeatureKey, orgId: string): Promise<ResolvedFeature<C>> {
    const cacheKey = `feat:${orgId}:${key}`;
    const hit = await this.redis.client.get(cacheKey);
    if (hit) return JSON.parse(hit);

    const rows = await this.db.system((tx) =>
      tx
        .select()
        .from(featureSettings)
        .where(
          and(
            eq(featureSettings.featureKey, key),
            or(eq(featureSettings.orgId, orgId), isNull(featureSettings.orgId)),
            lte(featureSettings.validFrom, new Date()),
          ),
        )
        .orderBy(desc(featureSettings.validFrom)),
    );
    const global = rows.find((r) => r.orgId === null);
    const org = rows.find((r) => r.orgId === orgId);
    const resolved: ResolvedFeature<C> = {
      key,
      enabled: org?.enabled ?? global?.enabled ?? false,
      config: { ...(global?.config ?? {}), ...(org?.config ?? {}) } as C,
      orgEditable: { ...(global?.orgEditable ?? {}), ...(org?.orgEditable ?? {}) },
    };
    await this.redis.client.set(cacheKey, JSON.stringify(resolved), 'EX', CACHE_SECONDS);
    return resolved;
  }

  async isOn(key: FeatureKey, orgId: string): Promise<boolean> {
    return (await this.get(key, orgId)).enabled;
  }

  /**
   * Save an org override. HQ may change anything; an org admin only `orgEditable` keys within limits.
   */
  async setForOrg(key: FeatureKey, orgId: string, input: { enabled?: boolean; config?: Record<string, any> }): Promise<ResolvedFeature> {
    const ctx = RequestContext.current();
    const isHq = ctx.hasHqPerm('feature.edit');
    if (!isHq) {
      ctx.assertPerm('feature.edit.allowed', orgId);
      const current = await this.get(key, orgId);
      if (input.enabled !== undefined && input.enabled !== current.enabled) {
        throw forbidden('FEATURE_LOCKED', 'Only HQ can switch this feature on or off');
      }
      for (const [k, v] of Object.entries(input.config ?? {})) {
        const limit = current.orgEditable[k];
        if (!limit) throw forbidden('FEATURE_LOCKED', `Setting ${k} can only be changed by HQ`);
        if (typeof v !== 'number' || (limit.min !== undefined && v < limit.min) || (limit.max !== undefined && v > limit.max)) {
          throw badRequest('OUT_OF_LIMIT', `${k} must be between ${limit.min ?? '-'} and ${limit.max ?? '-'}`, limit);
        }
      }
    }

    // A setting keeps its type: a number can never become text by mistake.
    const known = (await this.get(key, orgId)).config as Record<string, unknown>;
    for (const [k, v] of Object.entries(input.config ?? {})) {
      if (k in known && (typeof known[k] !== typeof v || Array.isArray(known[k]) !== Array.isArray(v))) throw badRequest('WRONG_TYPE', `${k} has the wrong kind of value`);
      if (k === 'nightBlock' && !(v.length === 2 && v.every((t: unknown) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t))))) throw badRequest('WRONG_TYPE', 'Two times like 21:00 are needed');
      if (k === 'milestones' && !(v.length >= 2 && v.length <= 5 && v.every((x: unknown) => Number.isInteger(x) && (x as number) > 0) && v.reduce((a: number, b: number) => a + b, 0) === 100)) throw badRequest('BAD_STAGES', 'Two to five parts that make 100 together');
      if (k === 'weeklyOff' && !(Number.isInteger(v) && v <= 6)) throw badRequest('WRONG_TYPE', 'A weekday is needed');
      if (k === 'hoursPerDay' && !(v >= 2 && v <= 12)) throw badRequest('OUT_OF_LIMIT', 'Between 2 and 12 hours', { min: 2, max: 12 });
      if (typeof v === 'number' && (!Number.isFinite(v) || v < 0)) throw badRequest('WRONG_TYPE', `${k} must be zero or more`);
      if (k in LOWEST && (v as number) < LOWEST[k]) throw badRequest('OUT_OF_LIMIT', `${k} must be at least ${LOWEST[k]}`);
    }

    await this.db.system(async (tx: Tx) => {
      const [existing] = await tx
        .select()
        .from(featureSettings)
        .where(and(eq(featureSettings.featureKey, key), eq(featureSettings.orgId, orgId)))
        .orderBy(desc(featureSettings.validFrom))
        .limit(1);
      const next = {
        enabled: input.enabled ?? existing?.enabled ?? (await this.get(key, orgId)).enabled,
        config: { ...(existing?.config ?? {}), ...(input.config ?? {}) },
      };
      if (existing) {
        await tx.update(featureSettings).set(next).where(eq(featureSettings.id, existing.id));
      } else {
        await tx.insert(featureSettings).values({ featureKey: key, orgId, ...next });
      }
      await this.audit.write(tx, { orgId, action: 'SETTING_CHANGED', entity: 'feature', entityId: key, before: existing ?? null, after: next });
    });
    await this.redis.client.del(`feat:${orgId}:${key}`);
    return this.get(key, orgId);
  }
}
