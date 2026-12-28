import { SetMetadata } from '@nestjs/common';
import { Permission, UserKind } from '@hs/shared';

export const IS_PUBLIC = 'isPublic';
/** Route needs no login (catalog, OTP, webhooks). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const KINDS = 'kinds';
/** Route is only for these user kinds. */
export const Kinds = (...kinds: UserKind[]) => SetMetadata(KINDS, kinds);

export const PERMS = 'perms';
/** Caller needs at least one of these permissions in some org; services then check the specific org. */
export const RequirePerm = (...perms: Permission[]) => SetMetadata(PERMS, perms);

export const NO_MASK = 'noMask';
/** Response is the caller's own data (profile); skip masking. */
export const NoMask = () => SetMetadata(NO_MASK, true);
