/** Masking helpers used by the API before personal data leaves the server. */

export function maskMobile(mobile: string | null | undefined): string | null {
  if (!mobile) return mobile ?? null;
  const d = mobile.replace(/\D/g, '').slice(-10);
  if (d.length < 10) return 'XXXXXXXXXX';
  return `${d.slice(0, 2)}XXX XX${d.slice(7)}`;
}

export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return email ?? null;
  const [user, domain] = email.split('@');
  if (!domain) return '***';
  return `${user.slice(0, 1)}***@${domain}`;
}

export function maskAccount(acc: string | null | undefined): string | null {
  if (!acc) return acc ?? null;
  return `XXXX${acc.slice(-4)}`;
}

export interface AddressSnapshot {
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  area: string;
  city: string;
  pincode: string;
  lat: number;
  lng: number;
}

/** Area-level address: what a vendor sees outside an active job, or an executive outside their zones. */
export function areaOnly(a: AddressSnapshot): Partial<AddressSnapshot> {
  return { area: a.area, city: a.city, pincode: a.pincode };
}

/** Unicode puts the ten digits of every script in a row, starting at a multiple the value can be read from. */
function digitValue(c: string): number {
  let cp = c.codePointAt(0)!;
  let n = 0;
  while (n < 9 && /\p{Nd}/u.test(String.fromCodePoint(cp - 1))) {
    cp--;
    n++;
  }
  return n;
}

/** Ready sentences. Each side reads them in their own language, so two people without a common one can still talk. */
export const CHAT_PRESETS = {
  VENDOR: ['COMING', 'LATE', 'HERE', 'CANT_FIND', 'PART', 'OK'],
  CUSTOMER: ['WHEN', 'COME_IN', 'WAIT', 'NOT_HOME', 'CANCEL_PART', 'OK'],
} as const;
export type ChatSide = keyof typeof CHAT_PRESETS;

/** Blocks phone numbers, UPI IDs, links and emails in chat messages. Returns true if the text is allowed. */
export function chatTextAllowed(text: string): boolean {
  // Numbers are also written in Indian digits, with dots, commas or words between them
  const plain = text.normalize('NFKC').replace(/\p{Nd}/gu, (c) => String(digitValue(c)));
  if (/\d{9}/.test(plain.replace(/[^\p{L}\p{N}]/gu, ''))) return false;
  if ((plain.match(/\d/g) ?? []).length >= 10) return false;
  if (/[a-z0-9._-]+\s*@\s*[a-z]{2,}/i.test(plain)) return false; // UPI IDs and emails
  if (/(https?:\/\/|www\.)/i.test(text)) return false;
  return true;
}
