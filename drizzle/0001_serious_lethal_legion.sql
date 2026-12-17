CREATE TABLE "mcp_oauth_clients" (
	"redirect_uri" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_synced_menus" (
	"partner_id" text PRIMARY KEY NOT NULL,
	"swiggy_restaurant_id" text NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_published_at" timestamp with time zone,
	"sync_history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"imported_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"published_items" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"access_token" text NOT NULL,
	"refresh_token" text,
	"token_type" text DEFAULT 'Bearer' NOT NULL,
	"expires_at" timestamp with time zone,
	"scope" text,
	"obtained_at" timestamp with time zone DEFAULT now() NOT NULL,
	"auth_mode" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campus_menu_items" DROP CONSTRAINT "campus_menu_price_pos";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "availability" text DEFAULT 'online' NOT NULL;--> statement-breakpoint
CREATE INDEX "campus_menu_pub_idx" ON "campus_menu_items" USING btree ("enabled","published");--> statement-breakpoint
CREATE UNIQUE INDEX "batches_date_rest_pp_uidx" ON "delivery_batches" USING btree ("meal_date","restaurant_id","pickup_point_id");--> statement-breakpoint
CREATE INDEX "wallet_tx_created_idx" ON "wallet_transactions" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "campus_menu_items" ADD CONSTRAINT "campus_menu_price_pos" CHECK ("campus_menu_items"."campus_price_inr" > 0 AND "campus_menu_items"."campus_price_inr" <= 5000);--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_status_chk" CHECK ("subscriptions"."status" IN ('active','paused','expired','cancelled','replaced'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_chk" CHECK ("users"."role" IN ('student','rider','restaurant','admin','super_admin'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_status_chk" CHECK ("users"."status" IN ('active','suspended'));