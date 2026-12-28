CREATE TABLE IF NOT EXISTS "order_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"from_user_id" uuid NOT NULL,
	"side" text NOT NULL,
	"preset" text,
	"body" text,
	"lang" text NOT NULL,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_messages_order" ON "order_messages" USING btree ("order_id","created_at");