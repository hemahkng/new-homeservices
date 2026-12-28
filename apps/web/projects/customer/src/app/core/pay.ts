import { inject, Injectable } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { store } from '@hs/web';
import { Api } from './api';
import { GatewayOrder } from './models';

interface Paid { paymentId: string; orderId: string; signature: string }
/** apps/web/native/razorpay: Razorpay's own payment screen, which also opens the UPI apps on the phone. */
const Native = registerPlugin<{ open(options: object): Promise<Paid> }>('HsRazorpay');

/** Opens Razorpay with the org's own key. In development the API accepts a test payment instead. */
@Injectable({ providedIn: 'root' })
export class Pay {
  private readonly api = inject(Api);

  /** True when the customer paid. Our server checks that with Razorpay itself; the app's word alone counts for nothing. */
  open(orderId: string, g: GatewayOrder, title: string): Promise<boolean> {
    return this.run(g, title, () => this.api.testPay(orderId, g.group), (p) => this.api.payVerify(orderId, p));
  }

  /** The same for somebody who came by a payment link and is not logged in. */
  openLink(token: string, g: GatewayOrder, title: string): Promise<boolean> {
    return this.run(g, title, () => this.api.linkTestPay(token), (p) => this.api.linkVerify(token, p));
  }

  private async run(g: GatewayOrder, title: string, test: () => Promise<unknown>, verify: (p: { paymentId: string; gatewayOrderId: string; signature: string }) => Promise<unknown>): Promise<boolean> {
    if (g.test) {
      await test();
      return true;
    }
    const options = {
      key: g.keyId, order_id: g.gatewayOrderId, amount: g.amountPaise, currency: g.currency, name: title, description: g.receipt,
      notes: g.notes, prefill: { contact: store.get<string | null>('mobile', null) ?? undefined }, theme: { color: '#1746A2' },
    };
    const paid = Capacitor.isNativePlatform() ? await Native.open(options).catch(() => null) : await this.inPage(options);
    if (!paid) return false;
    // If this fails (no signal), Razorpay's webhook still tells our server
    await verify({ paymentId: paid.paymentId, gatewayOrderId: paid.orderId, signature: paid.signature }).catch(() => undefined);
    return true;
  }

  private async inPage(options: object): Promise<Paid | null> {
    await this.script();
    return new Promise((resolve) => {
      new (window as any).Razorpay({
        ...options,
        handler: (r: Record<string, string>) => resolve({ paymentId: r['razorpay_payment_id'], orderId: r['razorpay_order_id'], signature: r['razorpay_signature'] }),
        modal: { ondismiss: () => resolve(null) },
      }).open();
    });
  }

  private script(): Promise<void> {
    if ((window as any).Razorpay) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.onload = () => resolve();
      s.onerror = () => {
        s.remove();
        reject(new Error('Razorpay did not load'));
      };
      document.head.append(s);
    });
  }
}
