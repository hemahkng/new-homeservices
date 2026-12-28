import { Component, computed, input } from '@angular/core';
import qrcode from 'qrcode-generator';

/** A code another phone can scan. Drawn here; the text never leaves the phone. */
@Component({
  selector: 'hs-qr',
  template: `<svg [attr.viewBox]="'0 0 ' + qr().size + ' ' + qr().size" shape-rendering="crispEdges" role="img" [attr.aria-label]="label()"><rect width="100%" height="100%" fill="#fff" /><path [attr.d]="qr().path" fill="#000" /></svg>`,
  styles: `:host { display: block; } svg { display: block; width: 100%; }`,
})
export class Qr {
  readonly text = input.required<string>();
  readonly label = input('QR');
  protected readonly qr = computed(() => {
    const q = qrcode(0, 'M');
    q.addData(this.text());
    q.make();
    const n = q.getModuleCount();
    let path = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { size: n + 8, path };
  });
}
