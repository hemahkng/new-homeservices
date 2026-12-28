export interface CancelFeeConfig {
  /** Cancelling is free this long after booking, for a wrong tap. */
  graceMinutes?: number;
  /** "Late" means fewer hours than this before the chosen time. */
  lateHours?: number;
  latePaise?: number;
  onTheWayPaise?: number;
  /** The vendor's part when they had already set out. */
  vendorCompensationPaise?: number;
  /** No new app booking until an old fee is paid. */
  blockUntilPaid?: boolean;
}
export interface Fee {
  feePaise: number;
  vendorPaise: number;
}
export const NO_FEE: Fee = { feePaise: 0, vendorPaise: 0 };

/** What a customer pays for cancelling now. Nothing when we are the ones who are late. */
export function cancelFee(o: { status: string; slotStart: Date; slotEnd: Date; createdAt: Date; totalPaise: number }, c: CancelFeeConfig, now = new Date()): Fee {
  if (o.status === 'ON_THE_WAY') {
    if (now >= o.slotEnd) return NO_FEE;
    const feePaise = Math.min(c.onTheWayPaise ?? 0, o.totalPaise);
    return { feePaise, vendorPaise: Math.min(c.vendorCompensationPaise ?? 0, feePaise) };
  }
  if (o.status !== 'ASSIGNED' || now >= o.slotStart) return NO_FEE;
  if (now.getTime() - o.createdAt.getTime() < (c.graceMinutes ?? 0) * 60000) return NO_FEE;
  const late = o.slotStart.getTime() - now.getTime() < (c.lateHours ?? 0) * 3600000;
  return late ? { feePaise: Math.min(c.latePaise ?? 0, o.totalPaise), vendorPaise: 0 } : NO_FEE;
}
