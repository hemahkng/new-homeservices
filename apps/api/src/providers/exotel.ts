import { Injectable } from '@nestjs/common';
import { env } from '../config';
import { callProvider } from './http';

/** Calls through our Exotel number: it rings the first person, then the second. Both see only our number. */
@Injectable()
export class Exotel {
  get ready(): boolean {
    const p = env.providers;
    return !!(p.exotelSid && p.exotelKey && p.exotelToken && p.exotelCallerId);
  }

  connect(from: string, to: string, ref: string, record: boolean): Promise<{ sid: string }> {
    return this.call({
      From: `+91${from}`,
      To: `+91${to}`,
      TimeLimit: '900',
      TimeOut: '40',
      Record: String(record),
      CustomField: ref,
      ...(env.publicApiUrl && {
        StatusCallback: `${env.publicApiUrl}/api/v1/calls/webhook/${env.providers.exotelWebhookSecret}`,
        'StatusCallbackEvents[0]': 'terminal',
        StatusCallbackContentType: 'application/json',
      }),
    });
  }

  /** Plays a recorded message made in Exotel's flow builder, for people who do not read. */
  playFlow(to: string, flowId: string): Promise<{ sid: string }> {
    return this.call({ From: `+91${to}`, Url: `http://my.exotel.com/${env.providers.exotelSid}/exoml/start_voice/${flowId}` });
  }

  private async call(form: Record<string, string>): Promise<{ sid: string }> {
    const p = env.providers;
    const r = await callProvider('EXOTEL', `${p.exotelUrl}/v1/Accounts/${p.exotelSid}/Calls/connect.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${p.exotelKey}:${p.exotelToken}`).toString('base64')}` },
      body: new URLSearchParams({ CallerId: p.exotelCallerId, ...form }),
    }, 15000);
    return { sid: String(r?.Call?.Sid ?? '') };
  }
}
