import PDFDocument from 'pdfkit';
import { FONTS } from '../orders/invoice-pdf';

export interface ReportTable {
  title: string;
  /** width in points; the first column is left-aligned, amounts are right-aligned. */
  cols: { head: string; w: number; right?: boolean }[];
  rows: string[][];
  foot?: string[];
}
export interface ReportDoc {
  title: string;
  lines: [string, string][];
  sums: { label: string; value: string; strong?: boolean }[];
  tables: ReportTable[];
  note: string;
}

/** A plain A4 report: who and when, the sums, then the lines behind them. */
export function renderReport(r: ReportDoc): Promise<Buffer> {
  const d = new PDFDocument({ size: 'A4', margin: 44, bufferPages: true, info: { Title: r.title } });
  const out: Buffer[] = [];
  d.on('data', (b: Buffer) => out.push(b));
  const done = new Promise<Buffer>((resolve, reject) => {
    d.on('end', () => resolve(Buffer.concat(out)));
    d.on('error', reject);
  });
  d.registerFont('r', FONTS.regular).registerFont('b', FONTS.bold);
  const [L, R] = [44, d.page.width - 44];
  const bottom = d.page.height - 60;
  let y = 44;
  d.fillColor('#38426b').font('b').fontSize(19).text(r.title, L, y);
  y = d.y + 6;
  for (const [k, v] of r.lines) {
    d.fillColor('#5b6078').font('r').fontSize(9.5).text(k, L, y, { width: 110 });
    d.fillColor('#1c2033').text(v, L + 115, y, { width: R - L - 115 });
    y = d.y + 2;
  }
  y += 12;
  for (const s of r.sums) {
    if (s.strong) d.moveTo(L, y - 2).lineTo(R, y - 2).lineWidth(0.8).strokeColor('#38426b').stroke();
    d.fillColor('#1c2033').font(s.strong ? 'b' : 'r').fontSize(s.strong ? 12.5 : 10.5).text(s.label, L, y + 2, { width: 330 });
    d.text(s.value, L + 330, y + 2, { width: R - L - 330, align: 'right' });
    y += s.strong ? 26 : 18;
  }
  for (const t of r.tables) {
    const row = (cells: string[], bold: boolean, fill?: string) => {
      d.font(bold ? 'b' : 'r').fontSize(8.5);
      const h = Math.max(...cells.map((c, n) => d.heightOfString(c, { width: t.cols[n].w - 8 }))) + 7;
      if (y + h > bottom) {
        d.addPage();
        y = 44;
        if (!bold) row(t.cols.map((c) => c.head), true, '#e6e9f4');
        d.font(bold ? 'b' : 'r').fontSize(8.5);
      }
      if (fill) d.rect(L, y, R - L, h).fill(fill);
      let x = L;
      cells.forEach((c, n) => {
        d.fillColor(fill ? '#38426b' : '#1c2033').text(c, x + 4, y + 3.5, { width: t.cols[n].w - 8, align: t.cols[n].right ? 'right' : 'left' });
        x += t.cols[n].w;
      });
      y += h;
      if (!fill) d.moveTo(L, y).lineTo(R, y).lineWidth(0.4).strokeColor('#d8dbe6').stroke();
    };
    if (y > bottom - 90) {
      d.addPage();
      y = 44;
    }
    d.fillColor('#1c2033').font('b').fontSize(12).text(t.title, L, y + 14);
    y = d.y + 6;
    row(t.cols.map((c) => c.head), true, '#e6e9f4');
    for (const c of t.rows) row(c, false);
    if (!t.rows.length) row(['–', ...t.cols.slice(1).map(() => '')], false);
    if (t.foot) row(t.foot, true);
  }
  if (y > bottom - 40) {
    d.addPage();
    y = 44;
  }
  d.fillColor('#5b6078').font('r').fontSize(8.5).text(r.note, L, y + 14, { width: R - L });
  const pages = d.bufferedPageRange().count;
  for (let n = 0; n < pages; n++) {
    d.switchToPage(n);
    d.page.margins.bottom = 0; // writing in the margin must not start a new page
    d.fillColor('#5b6078').font('r').fontSize(8).text(`${n + 1} / ${pages}`, L, d.page.height - 36, { width: R - L, align: 'right', lineBreak: false });
  }
  d.end();
  return done;
}
