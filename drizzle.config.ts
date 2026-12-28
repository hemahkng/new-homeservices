import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './apps/api/src/db/schema.ts',
  out: './apps/api/src/db/migrations',
  dbCredentials: { url: process.env.DATABASE_OWNER_URL ?? 'postgres://postgres:postgres@localhost:5432/homeservices' },
});
