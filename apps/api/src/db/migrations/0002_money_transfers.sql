CREATE TABLE IF NOT EXISTS "money_transfers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"party" text NOT NULL,
	"direction" text NOT NULL,
	"membership_id" uuid,
	"order_id" uuid,
	"amount_paise" integer NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_on" text NOT NULL,
	"note" text,
	"status" text NOT NULL,
	"journal_id" uuid,
	"created_by" uuid NOT NULL,
	"decided_by" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "money_transfers_org" ON "money_transfers" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "money_transfers_reference" ON "money_transfers" USING btree ("org_id","party","reference") WHERE status in ('WAITING','DONE') and reference is not null;