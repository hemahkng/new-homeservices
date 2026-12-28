import { Injectable } from '@nestjs/common';
import { env } from '../config';
import { callProvider, ProviderError } from './http';

/** SMS in India needs a DLT-approved template for every text; MSG91 gives each one an id (see docs/launch.md). */
@Injectable()
export class Msg91 {
  get ready(): boolean {
    return !!env.providers.msg91AuthKey;
  }

  /** The approved template for a text, in the person's language, else in English. */
  template(key: string, lang: string): string | null {
    const t = env.providers.smsTemplates[key];
    return t?.[lang] || t?.en || null;
  }

  /** Our own code through MSG91's OTP route. VOICE: MSG91 reads the same code out in a call. */
  async otp(mobile: string, code: string, lang: string, voice: boolean): Promise<void> {
    const template = this.template('otp', lang);
    if (!template) throw new ProviderError('MSG91', 'no otp template', false);
    const q = new URLSearchParams({ template_id: template, mobile: `91${mobile}`, otp: code, otp_length: String(code.length), otp_expiry: String(Math.ceil(env.otpTtlSeconds / 60)) });
    this.check(await callProvider('MSG91', `${env.providers.msg91Url}/api/v5/otp?${q}`, { method: 'POST', headers: this.headers(), body: '{}' }));
    if (voice) {
      const r = new URLSearchParams({ mobile: `91${mobile}`, retrytype: 'voice' });
      this.check(await callProvider('MSG91', `${env.providers.msg91Url}/api/v5/otp/retry?${r}`, { headers: this.headers() }));
    }
  }

  async sms(mobile: string, templateId: string, vars: Record<string, string>): Promise<void> {
    this.check(
      await callProvider('MSG91', `${env.providers.msg91Url}/api/v5/flow`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ template_id: templateId, short_url: '0', recipients: [{ mobiles: `91${mobile}`, ...vars }] }),
      }),
    );
  }

  private headers(): Record<string, string> {
    return { authkey: env.providers.msg91AuthKey, 'content-type': 'application/json', accept: 'application/json' };
  }

  /** MSG91 answers 200 with type "error" when it refuses. */
  private check(body: any): void {
    if (body?.type === 'error') throw new ProviderError('MSG91', String(body.message ?? 'refused').replace(/\d{8,}/g, '…').slice(0, 160), false);
  }
}
