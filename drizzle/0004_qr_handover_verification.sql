CREATE TABLE IF NOT EXISTS "qr_passes" (
  "pass_id" text PRIMARY KEY NOT NULL,
  "order_id" text NOT NULL REFERENCES "orders"("order_id") ON DELETE CASCADE,
  "student_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL,
  "token_ciphertext" text,
  "token_prefix" text NOT NULL,
  "meal_date" text NOT NULL,
  "slot_id" text NOT NULL,
  "batch_id" text,
  "pickup_point_id" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "valid_from" timestamp with time zone NOT NULL,
  "valid_until" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone,
  "revoked_reason" text,
  "redeemed_at" timestamp with time zone,
  "redeemed_by_rider_id" text,
  CONSTRAINT "qr_passes_status_chk" CHECK ("status" IN ('active', 'redeemed', 'expired', 'revoked')),
  CONSTRAINT "qr_passes_redeemed_ts_chk" CHECK ("status" <> 'redeemed' OR "redeemed_at" IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS "qr_passes_token_hash_uidx" ON "qr_passes" ("token_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "qr_passes_one_active_per_order_uidx" ON "qr_passes" ("order_id") WHERE ("status" = 'active');
CREATE INDEX IF NOT EXISTS "qr_passes_order_idx" ON "qr_passes" ("order_id");
CREATE INDEX IF NOT EXISTS "qr_passes_student_idx" ON "qr_passes" ("student_id");
CREATE INDEX IF NOT EXISTS "qr_passes_date_idx" ON "qr_passes" ("meal_date");

CREATE TABLE IF NOT EXISTS "delivery_events" (
  "event_id" text PRIMARY KEY NOT NULL,
  "order_id" text,
  "pass_id" text,
  "student_id" text,
  "rider_id" text,
  "actor_id" text,
  "actor_role" text,
  "batch_id" text,
  "pickup_point_id" text,
  "meal_date" text,
  "slot_id" text,
  "result" text NOT NULL,
  "error_code" text,
  "failure_reason" text,
  "correlation_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "delivery_events_order_idx" ON "delivery_events" ("order_id");
CREATE INDEX IF NOT EXISTS "delivery_events_pass_idx" ON "delivery_events" ("pass_id");
CREATE INDEX IF NOT EXISTS "delivery_events_rider_idx" ON "delivery_events" ("rider_id");
CREATE INDEX IF NOT EXISTS "delivery_events_created_idx" ON "delivery_events" ("created_at");
