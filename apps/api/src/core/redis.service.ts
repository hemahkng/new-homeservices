import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { env } from '../config';

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client = new Redis(env.redisUrl, { maxRetriesPerRequest: null });

  /** Short exclusive lock; returns a release function, or null if someone else holds it. */
  async lock(key: string, ttlMs = 5000): Promise<(() => Promise<void>) | null> {
    const token = Math.random().toString(36).slice(2);
    const ok = await this.client.set(key, token, 'PX', ttlMs, 'NX');
    if (!ok) return null;
    return async () => {
      const cur = await this.client.get(key);
      if (cur === token) await this.client.del(key);
    };
  }

  async onModuleDestroy(): Promise<void> {
    this.client.disconnect();
  }
}
