import { existsSync, readFileSync } from 'fs';

// Settings from .env in the folder the API is started in; real environment variables win. Tests use none of it.
if (!process.env.JEST_WORKER_ID && existsSync('.env')) process.loadEnvFile('.env');

/** Typed environment configuration with safe development defaults. */
function num(name: string, def: number): number {
  const v = process.env[name];
  return v === undefined || v === '' ? def : Number(v);
}

const isProd = process.env.NODE_ENV === 'production';

/** Secrets have development defaults, but production refuses to start without real ones. */
function secret(name: string, devDefault: string): string {
  const v = process.env[name];
  if (v) return v;
  if (isProd) throw new Error(`${name} must be set in production`);
  return devDefault;
}

/** Settings kept in a JSON file. A wrong path or broken file stops the start: better than silently sending nothing. */
function jsonFile<T>(name: string): T | null {
  const path = process.env[name];
  return path ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null;
}
type ByKeyAndLang = Record<string, Record<string, string>>;

/** Keys of outside services. Only here and on the server: never in the database, the apps or the log. */
const providers = {
  msg91AuthKey: process.env.MSG91_AUTH_KEY ?? '',
  msg91Url: process.env.MSG91_URL ?? 'https://control.msg91.com',
  /** { "otp": { "ta": "<template id>", "en": "…" }, "order.booked": { … } } */
  smsTemplates: jsonFile<ByKeyAndLang>('SMS_TEMPLATES_FILE') ?? {},
  fcm: jsonFile<{ project_id: string; client_email: string; private_key: string; token_uri: string }>('FCM_SERVICE_ACCOUNT_FILE'),
  fcmUrl: process.env.FCM_URL ?? 'https://fcm.googleapis.com',
  exotelUrl: process.env.EXOTEL_URL ?? 'https://api.in.exotel.com',
  exotelSid: process.env.EXOTEL_SID ?? '',
  exotelKey: process.env.EXOTEL_API_KEY ?? '',
  exotelToken: process.env.EXOTEL_API_TOKEN ?? '',
  exotelCallerId: process.env.EXOTEL_CALLER_ID ?? '',
  /** Part of the address Exotel reports to, because Exotel does not sign its reports. */
  exotelWebhookSecret: process.env.EXOTEL_WEBHOOK_SECRET ?? '',
  /** Recorded messages: { "job.offer": { "ta": "<flow id>" } } */
  voiceFlows: jsonFile<ByKeyAndLang>('VOICE_FLOWS_FILE') ?? {},
  /** Finds an address on the map and names a place. The public OpenStreetMap server is for trying out only: set your own when live. */
  geocoderUrl: process.env.GEOCODER_URL ?? (isProd || process.env.JEST_WORKER_ID ? '' : 'https://nominatim.openstreetmap.org'),
  /** Road route between two points (OSRM). The public server is a demo for trying out only. Empty = a straight line. */
  routerUrl: process.env.ROUTER_URL ?? (isProd || process.env.JEST_WORKER_ID ? '' : 'https://router.project-osrm.org'),
  razorpayUrl: process.env.RAZORPAY_URL ?? 'https://api.razorpay.com',
};

export const env = {
  providers,
  /** The API's own public address, for webhooks: https://api.example.in */
  publicApiUrl: (process.env.PUBLIC_API_URL ?? '').replace(/\/$/, ''),
  /** The customer website, for payment links: https://example.in */
  customerUrl: (process.env.CUSTOMER_URL ?? 'http://localhost:4200').replace(/\/$/, ''),
  /** Name at the end of every SMS; must match the DLT templates. */
  brandName: process.env.BRAND_NAME ?? 'Home Services',
  /** How many proxies stand in front. Without it every customer seems to have the proxy's address. */
  trustProxy: num('TRUST_PROXY', 0),
  /** All login codes in a day, for everyone: stops someone running up the SMS bill. */
  otpMaxSendsPerDay: num('OTP_MAX_SENDS_PER_DAY', 5000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: num('PORT', 3000),
  /** Restricted application role: row-level security always applies. */
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://hs_app:hs_app@localhost:5432/homeservices',
  /** Owner role: migrations and seed only. */
  databaseOwnerUrl: process.env.DATABASE_OWNER_URL ?? 'postgres://postgres:postgres@localhost:5432/homeservices',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  jwtSecret: secret('JWT_SECRET', 'dev-only-change-me-dev-only-change-me'),
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL ?? '15m',
  refreshTokenDays: num('REFRESH_TOKEN_DAYS', 30),
  /** 32-byte key, base64. Used to encrypt gateway secrets and other sensitive columns. */
  encryptionKey: secret('APP_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64')),
  /** Development only: return the OTP in the API response instead of sending an SMS. */
  otpDevEcho: !isProd && (process.env.OTP_DEV_ECHO ?? 'true') === 'true',
  /** Trying a new server before MSG91 is ready: the login page goes on, and the code is read on the server itself. */
  loginCodeOnServer: process.env.LOGIN_CODE_ON_SERVER === '1',
  otpTtlSeconds: num('OTP_TTL_SECONDS', 300),
  otpMaxSendsPerHour: num('OTP_MAX_SENDS_PER_HOUR', 5),
  otpMaxSendsPerIpPerHour: num('OTP_MAX_SENDS_PER_IP_PER_HOUR', 20),
  /** Folder for encrypted KYC papers and job photos. */
  storageDir: process.env.STORAGE_DIR ?? './storage',
  /** How long papers of a vendor who deleted the account stay, for theft and other police cases. Ask your lawyer. */
  papersKeepDays: num('PAPERS_KEEP_DAYS', 180),
  photoRadiusMeters: num('PHOTO_RADIUS_METERS', 500),
  /** Test payments (no real money): never available in production or when PAYMENTS_MODE=live. */
  testPayments: !isProd && process.env.PAYMENTS_MODE !== 'live',
  runWorkers: (process.env.RUN_WORKERS ?? 'true') === 'true',
  quoteTtlMinutes: num('QUOTE_TTL_MINUTES', 15),
  arrivalRadiusMeters: num('ARRIVAL_RADIUS_METERS', 200),
  slotHours: num('SLOT_HOURS', 2),
  timezoneOffsetMinutes: 330, // Asia/Kolkata
};
