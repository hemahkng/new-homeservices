import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, Observable } from 'rxjs';
import { maskEmail, maskMobile } from '@hs/shared';
import { NO_MASK } from './decorators';

const MOBILE_KEYS = new Set(['mobile', 'phone', 'customerMobile', 'vendorMobile']);
const EMAIL_KEYS = new Set(['email']);

/**
 * Masks personal data in every response, for every role (org admins and HQ included).
 * Masking happens on the server, so a full number never reaches an app or browser by accident.
 * Full values come only from POST /staff/pii/reveal (HQ / org admin, with a reason), which writes an audit row.
 * Routes that return the caller's own data are marked @NoMask().
 */
@Injectable()
export class MaskingInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const skip = this.reflector.getAllAndOverride<boolean>(NO_MASK, [context.getHandler(), context.getClass()]);
    if (skip) return next.handle();
    return next.handle().pipe(map((body) => (body instanceof StreamableFile ? body : maskDeep(body))));
  }
}

export function maskDeep(value: unknown, depth = 0): unknown {
  if (depth > 12 || value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string' && MOBILE_KEYS.has(k)) out[k] = maskMobile(v);
    else if (typeof v === 'string' && EMAIL_KEYS.has(k)) out[k] = maskEmail(v);
    else out[k] = maskDeep(v, depth + 1);
  }
  return out;
}
