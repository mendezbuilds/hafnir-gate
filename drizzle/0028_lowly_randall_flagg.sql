ALTER TABLE "native_token_launch" ADD COLUMN "effects_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "quest_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "xp_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "achievements_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "effects_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "effects_last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "effects_lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "effects_processing_owner" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "effects_last_error" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "effects_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD COLUMN "processing_owner" text;--> statement-breakpoint
CREATE INDEX "native_token_launch_effects_incomplete_idx" ON "native_token_launch" USING btree ("effects_status","effects_last_attempt_at") WHERE "native_token_launch"."launch_status" = 'confirmed' AND "native_token_launch"."effects_status" <> 'completed';--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD CONSTRAINT "native_token_launch_effects_status_chk" CHECK ("native_token_launch"."effects_status" IN ('pending', 'processing', 'completed', 'failed'));