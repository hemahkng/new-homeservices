import { Injectable } from '@nestjs/common';
import { createSign } from 'crypto';
import { env } from '../config';
import { callProvider, ProviderError } from './http';

export interface Push {
  title: string;
  body: string;
  /** Where the app opens when the person taps. */
  url: string;
  /** Rings like a call: a job offer that runs out in a minute. */
  urgent?: boolean;
  /** Seconds after which the message is worthless. */
  ttl?: number;
}

/** Firebase Cloud Messaging, HTTP v1, with a service account. */
@Injectable()
export class Fcm {
  private token: { value: string; until: number } | null = null;

  get ready(): boolean {
    return !!env.providers.fcm;
  }

  /** False when this phone no longer has the app: forget the token. */
  async send(deviceToken: string, p: Push): Promise<boolean> {
    const account = env.providers.fcm!;
    const channel = p.urgent ? 'offers' : 'updates';
    try {
      await callProvider('FCM', `${env.providers.fcmUrl}/v1/projects/${account.project_id}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: deviceToken,
            notification: { title: p.title, body: p.body },
            data: { url: p.url },
            android: { priority: 'HIGH', ...(p.ttl && { ttl: `${p.ttl}s` }), notification: { channel_id: channel, sound: 'default' } },
            apns: { headers: { 'apns-priority': '10', ...(p.ttl && { 'apns-expiration': String(Math.floor(Date.now() / 1000) + p.ttl) }) }, payload: { aps: { sound: 'default', ...(p.urgent && { 'interruption-level': 'time-sensitive' }) } } },
          },
        }),
      });
      return true;
    } catch (e) {
      if (e instanceof ProviderError) {
        const code = e.body?.error?.details?.find((d: any) => d.errorCode)?.errorCode;
        if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH' || (e.status === 400 && /registration token/i.test(e.message))) return false;
        if (e.status === 401) this.token = null;
      }
      throw e;
    }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const a = env.providers.fcm!;
    const now = Math.floor(Date.now() / 1000);
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: a.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: a.token_uri, iat: now, exp: now + 3600 })}`;
    const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(a.private_key, 'base64url')}`;
    const r = await callProvider('FCM', a.token_uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    this.token = { value: r.access_token, until: Date.now() + (r.expires_in - 300) * 1000 };
    return this.token.value;
  }
}
