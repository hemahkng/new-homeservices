import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DbService, Tx } from '../../db/db.service';
import { addresses, orgs, translations, zones } from '../../db/schema';
import { pointInPolygon } from '../../core/geo';
import { notFound } from '../../core/errors';
import { RequestContext } from '../../core/request-context';

export interface Serviceability {
  served: boolean;
  orgId?: string;
  orgCode?: string;
  orgStatus?: string;
  zoneId?: string;
  defaultLang?: string;
}

const BOOKABLE = new Set(['LIVE', 'WARNED']);

@Injectable()
export class LocationsService {
  constructor(private readonly db: DbService) {}

  /** Which org serves this point? Polygon first, then pincode. */
  async resolve(lat: number, lng: number, pincode?: string): Promise<Serviceability> {
    return this.db.system(async (tx) => {
      const rows = await tx
        .select({ zone: zones, org: orgs })
        .from(zones)
        .innerJoin(orgs, eq(orgs.id, zones.orgId))
        .where(eq(zones.active, true));
      const live = rows.filter((r) => r.org.status !== 'DRAFT' && r.org.status !== 'CLOSED');
      const hit =
        live.find((r) => r.zone.polygon && pointInPolygon(lng, lat, r.zone.polygon)) ??
        (pincode ? live.find((r) => r.zone.pincodes.includes(pincode)) : undefined);
      if (!hit) return { served: false };
      return {
        served: BOOKABLE.has(hit.org.status),
        orgId: hit.org.id,
        orgCode: hit.org.code,
        orgStatus: hit.org.status,
        zoneId: hit.zone.id,
        defaultLang: hit.org.defaultLang,
      };
    });
  }

  /** Areas we serve, for people who pick from a list instead of sharing their location. */
  async areas(lang: string) {
    return this.db.system(async (tx) => {
      const rows = await tx.select({ zone: zones, org: orgs }).from(zones).innerJoin(orgs, eq(orgs.id, zones.orgId)).where(eq(zones.active, true));
      const names = await tx.select().from(translations).where(eq(translations.entity, 'zone'));
      return rows
        .filter((r) => BOOKABLE.has(r.org.status) && r.zone.polygon?.length)
        .map((r) => {
          const ring = r.zone.polygon!;
          const mine = names.filter((n) => n.entityId === r.zone.id);
          return {
            zoneId: r.zone.id,
            orgId: r.org.id,
            name: mine.find((n) => n.lang === lang)?.text ?? mine.find((n) => n.lang === 'en')?.text ?? r.zone.name,
            nameEn: mine.find((n) => n.lang === 'en')?.text ?? r.zone.name,
            defaultLang: r.org.defaultLang,
            lat: ring.reduce((s, p) => s + p[1], 0) / ring.length,
            lng: ring.reduce((s, p) => s + p[0], 0) / ring.length,
          };
        });
    });
  }

  async addressForUser(tx: Tx, addressId: string, userId: string) {
    const [a] = await tx.select().from(addresses).where(and(eq(addresses.id, addressId), eq(addresses.userId, userId)));
    if (!a) throw notFound('Address');
    return a;
  }

  async listAddresses() {
    const userId = RequestContext.current().requireUser();
    return this.db.system((tx) => tx.select().from(addresses).where(eq(addresses.userId, userId)));
  }

  async addAddress(input: typeof addresses.$inferInsert) {
    const userId = RequestContext.current().requireUser();
    const where = await this.resolve(input.lat, input.lng, input.pincode);
    const [a] = await this.db.system((tx) => tx.insert(addresses).values({ ...input, userId }).returning());
    return { ...a, serviceability: where };
  }

  async changeAddress(id: string, input: Pick<typeof addresses.$inferInsert, 'line1' | 'line2' | 'landmark' | 'area' | 'city' | 'pincode' | 'lat' | 'lng'>) {
    const userId = RequestContext.current().requireUser();
    const where = await this.resolve(input.lat, input.lng, input.pincode);
    const { line1, area, city, pincode, lat, lng } = input;
    const a = await this.db.system(async (tx) => {
      await this.addressForUser(tx, id, userId);
      const [row] = await tx.update(addresses).set({ line1, area, city, pincode, lat, lng, landmark: input.landmark ?? null }).where(and(eq(addresses.id, id), eq(addresses.userId, userId))).returning();
      return row;
    });
    return { ...a, serviceability: where };
  }
}
