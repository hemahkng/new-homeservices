ALTER TABLE "payments" DROP CONSTRAINT "payments_gateway_payment_id_unique";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "kind" text DEFAULT 'JOB' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "visit_pay_paise" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "days" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stages" jsonb;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stage_reached" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_attempts" ADD COLUMN "group_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payments_gateway_order" ON "payments" USING btree ("gateway_payment_id","order_id");