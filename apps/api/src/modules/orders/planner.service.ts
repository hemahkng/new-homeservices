import { Injectable } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { env } from '../../config';
import { badRequest, conflict } from '../../core/errors';
import { FeaturesService } from '../../core/features.service';
import { istParts, istToUtc } from '../../core/geo';
import { Tx } from '../../db/db.service';
import { QuoteLine, services, subcategories } from '../../db/schema';
import { PricingService } from '../pricing/pricing.service';
import { AssignmentService, Candidate } from './assignment.service';

const DAY = 86400000;
const LAST_HOUR = 20;

export interface MultiDayConfig {
  /** Percent at booking, on the way, at the end. */
  milestones?: number[];
  hoursPerDay?: number;
  /** 0 = Sunday. Nobody works on long jobs on this day. */
  weeklyOff?: number;
  maxDays?: number;
}
/** One order of a booking: the work one vendor does, and when. */
export interface Part {
  lines: QuoteLine[];
  slotStart: Date;
  slotEnd: Date;
  days: number;
  stages: number[] | null;
  candidates: Candidate[];
}
interface Ask {
  orgId: string;
  lines: QuoteLine[];
  slotStart: Date;
  lat: number;
  lng: number;
}

/**
 * Turns a cart and a time into orders. One vendor who can do everything is best. If nobody can, the cart is split by trade,
 * and each trade needs its own vendor at that time. Work longer than a day runs over several working days and is paid in stages.
 */
@Injectable()
export class PlannerService {
  constructor(
    private readonly features: FeaturesService,
    private readonly assignment: AssignmentService,
    private readonly pricing: PricingService,
  ) {}

  /** "variantId:qty,variantId:qty" from a query string, priced for a branch. */
  async lines(tx: Tx, orgId: string, text: string): Promise<QuoteLine[]> {
    const items = text.split(',').map((x) => x.split(':')).map(([variantId, n]) => ({ variantId, qty: Number(n) }));
    if (items.length > 30 || items.some((x) => !/^[0-9a-f-]{36}$/i.test(x.variantId))) throw badRequest('VALIDATION', 'Unknown services');
    return this.pricing.priceLines(tx, orgId, items);
  }

  /** When the work ends, or null when it does not fit at this time. */
  async window(orgId: string, lines: QuoteLine[], start: Date): Promise<Pick<Part, 'slotEnd' | 'days' | 'stages'> | null> {
    const minutes = lines.reduce((s, l) => s + l.durationMin, 0);
    const step = env.slotHours * 60;
    const at = (hours: number) => new Date(start.getTime() + hours * 3600000);
    if (minutes <= step) return { slotEnd: at(env.slotHours), days: 0, stages: null };
    const f = await this.features.get<MultiDayConfig>('MULTI_DAY', orgId);
    if (!f.enabled) return null;
    const perDay = f.config.hoursPerDay ?? 8;
    const { minutes: from, ymd, weekday } = istParts(start);
    if (minutes <= perDay * 60) {
      const hours = Math.ceil(minutes / step) * env.slotHours;
      return from / 60 + hours <= LAST_HOUR ? { slotEnd: at(hours), days: 0, stages: null } : null;
    }
    const days = Math.ceil(minutes / (perDay * 60));
    const off = f.config.weeklyOff ?? 0;
    if (days > (f.config.maxDays ?? 20) || from / 60 + perDay > LAST_HOUR || weekday === off) return null;
    let last = istToUtc(ymd, 0).getTime();
    for (let left = days - 1; left > 0; ) {
      last += DAY;
      if (istParts(new Date(last)).weekday !== off) left--;
    }
    return { slotEnd: new Date(last + (from + perDay * 60) * 60000), days, stages: f.config.milestones ?? [30, 40, 30] };
  }

  private async part(tx: Tx, a: Ask, lines: QuoteLine[]): Promise<Part | null> {
    const w = await this.window(a.orgId, lines, a.slotStart);
    if (!w) return null;
    const candidates = await this.assignment.ranked(tx, { orgId: a.orgId, serviceIds: lines.map((l) => l.serviceId), slotStart: a.slotStart, slotEnd: w.slotEnd, lat: a.lat, lng: a.lng });
    return { lines, slotStart: a.slotStart, ...w, candidates };
  }

  /** The orders for this cart at this time, or why it cannot be done. `oneVendor`: a person has chosen who goes. */
  async plan(tx: Tx, a: Ask, oneVendor = false): Promise<Part[]> {
    const whole = await this.part(tx, a, a.lines);
    if (whole?.candidates.length) return [whole];
    const split = !oneVendor && (await this.features.isOn('CART_SPLIT', a.orgId)) ? await this.byTrade(tx, a.lines) : [];
    if (split.length < 2) {
      if (!whole) throw badRequest('JOB_TOO_LONG', 'This work does not fit at this time; choose a morning, or an executive will plan it with you');
      throw conflict('SLOT_UNAVAILABLE', 'This slot was just taken. Please choose another slot.');
    }
    const parts: Part[] = [];
    for (const lines of split) {
      const p = await this.part(tx, a, lines);
      if (!p) throw badRequest('JOB_TOO_LONG', 'This work does not fit at this time; choose a morning, or an executive will plan it with you');
      parts.push(p);
    }
    if (!this.everyoneFinds(parts)) throw conflict('SLOT_UNAVAILABLE', 'This slot was just taken. Please choose another slot.');
    return parts;
  }

  async tryPlan(tx: Tx, a: Ask): Promise<Part[] | null> {
    if (a.slotStart.getTime() < Date.now() + 30 * 60000) return null;
    return this.plan(tx, a).catch((e) => {
      if (['JOB_TOO_LONG', 'SLOT_UNAVAILABLE'].includes(e?.getResponse?.()?.code)) return null;
      throw e;
    });
  }

  private async byTrade(tx: Tx, lines: QuoteLine[]): Promise<QuoteLine[][]> {
    const rows = await tx.select({ s: services.id, c: subcategories.categoryId }).from(services).innerJoin(subcategories, eq(subcategories.id, services.subcategoryId)).where(inArray(services.id, lines.map((l) => l.serviceId)));
    const out = new Map<string, QuoteLine[]>();
    for (const l of lines) {
      const c = rows.find((r) => r.s === l.serviceId)!.c;
      out.set(c, [...(out.get(c) ?? []), l]);
    }
    return [...out.values()];
  }

  /** The visits happen together, so one person cannot be counted for two of them. */
  private everyoneFinds(parts: Part[], taken = new Set<string>()): boolean {
    const [p, ...rest] = [...parts].sort((x, y) => x.candidates.length - y.candidates.length);
    if (!p) return true;
    return p.candidates.some((c) => !taken.has(c.vendorId) && this.everyoneFinds(rest, new Set([...taken, c.vendorId])));
  }
}
