CREATE TABLE IF NOT EXISTS "vendor_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"from_org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"from_ts" timestamp with time zone,
	"to_ts" timestamp with time zone,
	"home_too" boolean DEFAULT false NOT NULL,
	"base_lat" double precision NOT NULL,
	"base_lng" double precision NOT NULL,
	"radius_km" double precision NOT NULL,
	"reason" text,
	"decided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vendor_leaves" ADD COLUMN "move_id" uuid;--> statement-breakpoint
ALTER TABLE "vendor_memberships" ADD COLUMN "valid_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vendor_memberships" ADD COLUMN "valid_to" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_moves_vendor" ON "vendor_moves" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_moves_org" ON "vendor_moves" USING btree ("org_id","status");