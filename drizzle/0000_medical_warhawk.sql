CREATE TABLE "audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"ip" text NOT NULL,
	"detail" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campus_menu_items" (
	"campus_menu_id" text PRIMARY KEY NOT NULL,
	"partner_id" text DEFAULT 'SWIGGY-DIRECT' NOT NULL,
	"swiggy_restaurant_id" text NOT NULL,
	"restaurant_name" text NOT NULL,
	"swiggy_item_id" text NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT 'Main Course' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_veg" boolean DEFAULT true NOT NULL,
	"original_swiggy_price_inr" numeric(10, 2),
	"campus_price_inr" numeric(10, 2) NOT NULL,
	"image_url" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campus_menu_price_pos" CHECK ("campus_menu_items"."campus_price_inr" > 0)
);
--> statement-breakpoint
CREATE TABLE "contact_inquiries" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_batches" (
	"batch_id" text PRIMARY KEY NOT NULL,
	"meal_date" text NOT NULL,
	"restaurant_id" text NOT NULL,
	"restaurant_pickup" text NOT NULL,
	"pickup_point_id" text NOT NULL,
	"pickup_point_name" text NOT NULL,
	"order_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rider_id" text,
	"status" text DEFAULT 'pending_assignment' NOT NULL,
	"assigned_at" timestamp with time zone,
	"picked_up_at" timestamp with time zone,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "failed_handovers" (
	"id" text PRIMARY KEY NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"rider_id" text NOT NULL,
	"pickup_point_id" text,
	"reason" text NOT NULL,
	"qr_snippet" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_activity_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"tool_name" text NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"success" boolean NOT NULL,
	"duration_ms" integer NOT NULL,
	"request_summary" text NOT NULL,
	"response_summary" text NOT NULL,
	"error_details" text,
	"http_status" integer
);
--> statement-breakpoint
CREATE TABLE "mcp_search_history" (
	"id" text PRIMARY KEY NOT NULL,
	"query" text NOT NULL,
	"cuisine" text,
	"location" text,
	"address_id" text,
	"result_count" integer DEFAULT 0 NOT NULL,
	"success" boolean DEFAULT true NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_shortlisted" (
	"swiggy_restaurant_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"cuisines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"area" text,
	"rating" text,
	"sla" text,
	"cost_for_two" text,
	"shortlisted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meal_slots" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"delivery_window" text NOT NULL,
	"cutoff_time" text DEFAULT '20:00' NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"order_id" text PRIMARY KEY NOT NULL,
	"student_id" text NOT NULL,
	"student_name" text NOT NULL,
	"subscription_id" text NOT NULL,
	"restaurant_id" text NOT NULL,
	"dish_id" text NOT NULL,
	"dish_name" text NOT NULL,
	"is_veg" boolean DEFAULT true NOT NULL,
	"meal_date" text NOT NULL,
	"slot_id" text NOT NULL,
	"slot_label" text NOT NULL,
	"pickup_point_id" text NOT NULL,
	"pickup_point_name" text NOT NULL,
	"status" text NOT NULL,
	"payment_status" text NOT NULL,
	"locked_at_cutoff" boolean DEFAULT false NOT NULL,
	"qr_token" text NOT NULL,
	"qr_verified_at" timestamp with time zone,
	"verified_by_rider_id" text,
	"rider_id" text NOT NULL,
	"amount_inr" numeric(10, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_qr_token_unique" UNIQUE("qr_token")
);
--> statement-breakpoint
CREATE TABLE "partner_applications" (
	"partner_id" text PRIMARY KEY NOT NULL,
	"swiggy_restaurant_id" text NOT NULL,
	"restaurant_name" text NOT NULL,
	"cuisines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"area" text,
	"status" text NOT NULL,
	"contact" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"operating_slots" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"kitchen_dispatch" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"review_notes" text,
	"rejected_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	CONSTRAINT "partner_applications_swiggy_restaurant_id_unique" UNIQUE("swiggy_restaurant_id")
);
--> statement-breakpoint
CREATE TABLE "pickup_points" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"zone" text NOT NULL,
	"batch_code" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" text PRIMARY KEY NOT NULL,
	"swiggy_restaurant_id" text,
	"name" text NOT NULL,
	"cuisines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"area" text,
	"kitchen_address" text,
	"fssai_number" text,
	"staging_bay" text,
	"packaging_type" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurants_swiggy_restaurant_id_unique" UNIQUE("swiggy_restaurant_id")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"ip" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"subscription_id" text PRIMARY KEY NOT NULL,
	"student_id" text NOT NULL,
	"plan" text NOT NULL,
	"status" text NOT NULL,
	"meals_total" integer NOT NULL,
	"meals_remaining" integer NOT NULL,
	"price_inr" numeric(10, 2) NOT NULL,
	"start_date" text NOT NULL,
	"end_date" text NOT NULL,
	"paused_until" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_credits_non_neg" CHECK ("subscriptions"."meals_remaining" >= 0)
);
--> statement-breakpoint
CREATE TABLE "system_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"campus_name" text NOT NULL,
	"cutoff_time" text DEFAULT '20:00' NOT NULL,
	"max_batch_capacity" integer DEFAULT 60 NOT NULL,
	"maintenance_mode" boolean DEFAULT false NOT NULL,
	"require_partner_approval_before_sync" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"password_hash" text NOT NULL,
	"restaurant_id" text,
	"campus_zone" text,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "wallet_accounts" (
	"student_id" text PRIMARY KEY NOT NULL,
	"balance_inr" numeric(10, 2) DEFAULT '0' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_non_negative" CHECK ("wallet_accounts"."balance_inr" >= 0)
);
--> statement-breakpoint
CREATE TABLE "wallet_transactions" (
	"tx_id" text PRIMARY KEY NOT NULL,
	"student_id" text NOT NULL,
	"subscription_id" text,
	"type" text NOT NULL,
	"amount_inr" numeric(10, 2) NOT NULL,
	"credits_delta" integer DEFAULT 0 NOT NULL,
	"payment_status" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "delivery_batches" ADD CONSTRAINT "delivery_batches_pickup_point_id_pickup_points_id_fk" FOREIGN KEY ("pickup_point_id") REFERENCES "public"."pickup_points"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_pickup_point_id_pickup_points_id_fk" FOREIGN KEY ("pickup_point_id") REFERENCES "public"."pickup_points"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_accounts" ADD CONSTRAINT "wallet_accounts_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_ts_idx" ON "audit_logs" USING btree ("timestamp");--> statement-breakpoint
CREATE UNIQUE INDEX "campus_menu_swiggy_pair_uidx" ON "campus_menu_items" USING btree ("swiggy_restaurant_id","swiggy_item_id");--> statement-breakpoint
CREATE INDEX "batches_date_idx" ON "delivery_batches" USING btree ("meal_date");--> statement-breakpoint
CREATE INDEX "batches_rider_idx" ON "delivery_batches" USING btree ("rider_id");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_student_date_active_uidx" ON "orders" USING btree ("student_id","meal_date") WHERE "orders"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "orders_meal_date_idx" ON "orders" USING btree ("meal_date");--> statement-breakpoint
CREATE INDEX "orders_rider_idx" ON "orders" USING btree ("rider_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "subscriptions_student_idx" ON "subscriptions" USING btree ("student_id");--> statement-breakpoint
CREATE INDEX "users_role_idx" ON "users" USING btree ("role");--> statement-breakpoint
CREATE INDEX "wallet_tx_student_idx" ON "wallet_transactions" USING btree ("student_id");