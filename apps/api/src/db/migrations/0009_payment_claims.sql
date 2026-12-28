CREATE TABLE "payment_claims" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "method" text NOT NULL,
  "amount_paise" integer NOT NULL,
  "status" text DEFAULT 'WAITING' NOT NULL,
  "claimed_by" uuid NOT NULL,
  "decided_by" uuid,
  "decided_kind" text,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "payment_claims_order" ON "payment_claims" ("order_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_claims_one_open" ON "payment_claims" ("order_id") WHERE "status" = 'WAITING';
