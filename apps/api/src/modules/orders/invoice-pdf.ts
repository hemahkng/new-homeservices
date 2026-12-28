import PDFDocument from 'pdfkit';
import { dirname, join } from 'path';
import type { InvoiceKind, InvoiceSnapshot } from './invoices.service';

const TITLE: Record<InvoiceKind, string> = { INVOICE: 'Tax invoice', RECEIPT: 'Receipt', CREDIT_NOTE: 'Credit note', DEBIT_NOTE: 'Debit note' };
const font = (pkg: string, weight: string, file: string) => join(dirname(require.resolve(`@expo-google-fonts/${pkg}/package.json`)), weight, `${file}_${weight}.ttf`);
export const FONTS = { regular: font('noto-sans', '400Regular', 'NotoSans'), bold: font('noto-sans', '700Bold', 'NotoSans') };
const SCRIPT: Record<string, string> = {
  ta: font('noto-sans-tamil', '400Regular', 'NotoSansTamil'),
  te: font('noto-sans-telugu', '400Regular', 'NotoSansTelugu'),
  kn: font('noto-sans-kannada', '400Regular', 'NotoSansKannada'),
  ml: font('noto-sans-malayalam', '400Regular', 'NotoSansMalayalam'),
  hi: font('noto-sans-devanagari', '400Regular', 'NotoSansDevanagari'),
};
const RANGES: [string, RegExp][] = [
  ['hi', /[\u0900-\u097f]/], ['ta', /[\u0b80-\u0bff]/], ['te', /[\u0c00-\u0c7f]/], ['kn', /[\u0c80-\u0cff]/], ['ml', /[\u0d00-\u0d7f]/],
];
const rs = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (ymd: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ymd}T00:00:00Z`));

/** One A4 page (more if there are many lines). English labels, item names also in the customer's language. */
export function renderInvoice(kind: InvoiceKind, number: string, s: InvoiceSnapshot): Promise<Buffer> {
  const d = new PDFDocument({ size: 'A4', margin: 44, info: { Title: `${TITLE[kind]} ${number}`, Author: s.seller.name } });
  const out: Buffer[] = [];
  d.on('data', (b: Buffer) => out.push(b));
  const done = new Promise<Buffer>((resolve, reject) => {
    d.on('end', () => resolve(Buffer.concat(out)));
    d.on('error', reject);
  });
  d.registerFont('r', FONTS.regular).registerFont('b', FONTS.bold);
  const [L, R] = [44, d.page.width - 44];
  const taxed = !!s.seller.gstin;
  /** Names and addresses may be typed in any Indian script: draw each run in a font that has it. */
  const text = (t: string, x: number, y: number, w: number, size = 9.5, color = '#1c2033', bold = false): number => {
    const lang = RANGES.find(([, re]) => re.test(t))?.[0];
    d.fillColor(color).font(bold ? 'b' : 'r').fontSize(size);
    if (!lang) {
      d.text(t, x, y, { width: w });
      return d.y;
    }
    const runs = t.split(/(\s+)/).reduce<{ own: boolean; t: string }[]>((a, word) => {
      const own = RANGES.some(([, re]) => re.test(word)) || (/^\s+$/.test(word) && !!a.at(-1)?.own);
      const last = a.at(-1);
      if (last && last.own === own) last.t += word;
      else a.push({ own, t: word });
      return a;
    }, []);
    runs.forEach((run, n) => {
      const l = RANGES.find(([, re]) => re.test(run.t))?.[0];
      d.font(l ? SCRIPT[l] : bold ? 'b' : 'r').fontSize(size);
      // One baseline for all scripts
      const opt = { width: w, continued: n < runs.length - 1, baseline: 'alphabetic' as const };
      if (n === 0) d.text(run.t, x, y + size * 1.07, opt);
      else d.text(run.t, opt);
    });
    d.y -= size * 0.85;
    return d.y;
  };
  const right = (t: string, x: number, y: number, w: number, size = 9.5, bold = false) => d.fillColor('#1c2033').font(bold ? 'b' : 'r').fontSize(size).text(t, x, y, { width: w, align: 'right' });
  const rule = (y: number, color = '#d8dbe6') => d.moveTo(L, y).lineTo(R, y).lineWidth(0.8).strokeColor(color).stroke();

  /* Who and what */
  let y = text(s.seller.name, L, 44, 290, 14, '#1c2033', true);
  if (s.seller.address) y = text(s.seller.address, L, y + 2, 290);
  if (s.seller.gstin) y = text(`GSTIN ${s.seller.gstin}`, L, y + 2, 290);
  d.fillColor('#38426b').font('b').fontSize(20).text(TITLE[kind], 330, 42, { width: R - 330, align: 'right' });
  let ry = d.y + 2;
  for (const [k, v] of [['Number', number], ['Date', day(s.issuedOn)], ['Booking', s.orderNo], ['Work date', day(s.workDate)], ...(s.against ? [['Against', `${s.against.number}, ${day(s.against.issuedOn)}`]] : [])]) {
    d.fillColor('#5b6078').font('r').fontSize(9.5).text(k, 330, ry, { width: 90 });
    right(v, 400, ry, R - 400, 9.5, k === 'Number');
    ry = d.y + 1;
  }
  y = Math.max(y, ry) + 14;
  rule(y);
  y = text('Bill to', L, y + 10, 300, 9.5, '#5b6078');
  if (s.buyer.name) y = text(s.buyer.name, L, y, 400, 11, '#1c2033', true);
  y = text(s.buyer.address, L, y + 1, 400) + 16;

  /* Lines */
  const cols = taxed
    ? { sac: 212, qty: 254, rate: 274, disc: 332, tax: 380, gst: 444, end: R }
    : { sac: 0, qty: 330, rate: 360, disc: 430, tax: 0, gst: 0, end: R };
  const nameW = (taxed ? cols.sac : cols.qty) - L - 8;
  const head = () => {
    d.rect(L, y, R - L, 20).fill('#e6e9f4');
    const h = (t: string, x: number, w: number, align: 'left' | 'right' = 'right') => d.fillColor('#38426b').font('b').fontSize(8.5).text(t, x, y + 5, { width: w, align });
    h('Work', L + 6, nameW, 'left');
    h('Qty', cols.qty - 6, 26);
    h('Price', cols.rate, 54);
    h('Discount', cols.disc, 44);
    if (taxed) {
      h('SAC', cols.sac, 44, 'left');
      h('Taxable', cols.tax, 60);
      h('GST', cols.gst, 28);
    }
    h('Amount', cols.end - 78, 72);
    y += 26;
  };
  head();
  for (const l of s.lines) {
    if (y > d.page.height - 230) {
      d.addPage();
      y = 44;
      head();
    }
    const top = y;
    let bottom = text(l.names.en ?? Object.values(l.names)[0] ?? '', L + 6, y, nameW);
    if (s.lang !== 'en' && l.names[s.lang]) bottom = text(l.names[s.lang], L + 6, bottom, nameW, 8.5, '#5b6078');
    const cell = (t: string, x: number, w: number) => right(t, x, top, w, taxed ? 8.5 : 9.5);
    cell(String(l.qty), cols.qty - 6, 26);
    cell(rs(l.unitPaise), cols.rate, 54);
    cell(l.discountPaise ? rs(l.discountPaise) : '–', cols.disc, 44);
    if (taxed) {
      d.fillColor('#1c2033').font('r').fontSize(8.5).text(l.sac, cols.sac, top, { width: 44 });
      cell(rs(l.taxablePaise), cols.tax, 60);
      cell(`${l.rate}%`, cols.gst, 28);
    }
    cell(rs(l.totalPaise), cols.end - 78, 72);
    y = Math.max(bottom, top + 14) + 7;
    rule(y - 3);
  }

  /* Totals. Work happens at the customer's place, in the branch's own state: CGST and SGST in equal halves. */
  y += 6;
  const total = (k: string, v: string, strong = false) => {
    d.fillColor(strong ? '#1c2033' : '#5b6078').font(strong ? 'b' : 'r').fontSize(strong ? 13 : 9.5).text(k, 330, y, { width: 120 });
    right(v, 440, y, R - 444, strong ? 13 : 9.5, strong);
    y += strong ? 22 : 15;
  };
  if (taxed) {
    total('Taxable value', rs(s.taxablePaise));
    total('CGST', rs(s.taxPaise / 2));
    total('SGST', rs(s.taxPaise / 2));
  }
  total(kind === 'CREDIT_NOTE' ? 'Total credit' : 'Total', rs(s.totalPaise), true);
  y += 8;
  const note = kind === 'CREDIT_NOTE' ? 'This note reduces the bill named above.' : kind === 'DEBIT_NOTE' ? 'This note increases the bill named above.' : taxed ? 'Prices include GST. Paid in full.' : 'Paid in full. The seller is not registered for GST; no tax is charged.';
  text(note, L, y, R - L);
  text('Computer generated. No signature needed.', L, d.y + 2, R - L, 8.5, '#5b6078');
  d.end();
  return done;
}
