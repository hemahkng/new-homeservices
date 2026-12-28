/**
 * A login code without SMS, for trying a new server before MSG91 and DLT are ready. Only somebody who may run programs on
 * the server can use it. The number must first have been typed into the login page; the code replaces the one sent there.
 *   docker compose -f infra/compose.yml exec api node dist/scripts/login-code.js 9xxxxxxxxx
 */
import Redis from 'ioredis';
import { randomDigits, sha256 } from '../apps/api/src/core/crypto';
import { env } from '../apps/api/src/config';

async function main(): Promise<void> {
  const mobile = (process.argv[2] ?? '').replace(/\D/g, '').slice(-10);
  if (!/^[6-9]\d{9}$/.test(mobile)) throw new Error('Give a 10-digit mobile number');
  const redis = new Redis(env.redisUrl);
  try {
    const code = randomDigits(6);
    await redis.set(`otp:${mobile}`, JSON.stringify({ h: sha256(`${mobile}:${code}`), a: 0 }), 'EX', env.otpTtlSeconds);
    console.log(`Code for ${mobile}: ${code} (valid ${env.otpTtlSeconds / 60} minutes)`);
  } finally {
    redis.disconnect();
  }
}
main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
