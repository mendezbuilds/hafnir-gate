ALTER TABLE "market_asset" ADD COLUMN "last_curve_attempt_at" timestamp;--> statement-breakpoint
ALTER TABLE "market_asset" ADD COLUMN "curve_failure_count" integer DEFAULT 0 NOT NULL;