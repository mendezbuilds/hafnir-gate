ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "processing_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "referral_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "arena_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "xp_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "achievements_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "processing_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "trade_attr_incomplete_idx" ON "trade_attribution_snapshot" USING btree ("processing_status","last_attempt_at") WHERE "trade_attribution_snapshot"."processing_status" <> 'completed';--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD CONSTRAINT "trade_attr_processing_status_chk" CHECK ("trade_attribution_snapshot"."processing_status" IN ('pending', 'processing', 'completed', 'failed'));