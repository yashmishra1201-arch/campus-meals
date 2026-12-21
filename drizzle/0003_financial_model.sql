ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "pricing_version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "addon_type" text DEFAULT 'none' NOT NULL;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "addon_price_inr" numeric(10, 2) DEFAULT '0' NOT NULL;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "pricing_version" integer DEFAULT 1 NOT NULL;

CREATE TABLE IF NOT EXISTS "pricing_versions" (
  "version" integer PRIMARY KEY NOT NULL,
  "config" jsonb NOT NULL,
  "updated_by" text NOT NULL,
  "note" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
