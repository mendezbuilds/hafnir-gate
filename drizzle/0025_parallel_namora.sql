CREATE TABLE "achievement_definition" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"rarity" text NOT NULL,
	"metric_type" text NOT NULL,
	"threshold_value" numeric(24, 8) NOT NULL,
	"xp_amount" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "achievement_definition_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "arena_campaign" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"season_number" integer NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"economics_status" text DEFAULT 'unconfigured' NOT NULL,
	"prize_pool_usd" numeric(24, 8),
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"config_json" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arena_campaign_slug_unique" UNIQUE("slug"),
	CONSTRAINT "arena_campaign_status_chk" CHECK ("arena_campaign"."status" IN ('upcoming', 'active', 'ended'))
);
--> statement-breakpoint
CREATE TABLE "arena_mission_progress" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"campaign_id" text,
	"period_type" text NOT NULL,
	"period_key" text NOT NULL,
	"mission_key" text NOT NULL,
	"progress_usd" numeric(24, 8) DEFAULT '0.00000000' NOT NULL,
	"progress_count" integer DEFAULT 0 NOT NULL,
	"target_usd" numeric(24, 8),
	"target_count" integer,
	"points_awarded" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "arena_points_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"user_id" text NOT NULL,
	"campaign_id" text,
	"period_day_key" text NOT NULL,
	"period_week_key" text NOT NULL,
	"source_type" text NOT NULL,
	"source_ref" text NOT NULL,
	"points" integer NOT NULL,
	"metadata" text,
	"awarded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arena_points_ledger_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "arena_quest_completion" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"user_id" text NOT NULL,
	"quest_id" text NOT NULL,
	"progress_usd" numeric(24, 8) DEFAULT '0.00000000' NOT NULL,
	"progress_count" integer DEFAULT 0 NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"completed_at" timestamp with time zone,
	"usdc_reward_usd" numeric(24, 8),
	"claim_status" text DEFAULT 'unconfigured' NOT NULL,
	"claimed_at" timestamp with time zone,
	"payout_request_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arena_quest_completion_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "arena_special_quest" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"quest_type" text NOT NULL,
	"market_bucket" text,
	"target_usd" numeric(24, 8),
	"target_count" integer,
	"economics_status" text DEFAULT 'unconfigured' NOT NULL,
	"usdc_reward_usd" numeric(24, 8),
	"funded_pool_active" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arena_special_quest_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "arena_streak" (
	"user_id" text PRIMARY KEY NOT NULL,
	"current_streak" integer DEFAULT 0 NOT NULL,
	"longest_streak" integer DEFAULT 0 NOT NULL,
	"last_active_day" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trade_attribution_snapshot" (
	"id" text PRIMARY KEY NOT NULL,
	"execution_key" text NOT NULL,
	"solana_execution_id" text,
	"evm_execution_id" text,
	"user_id" text NOT NULL,
	"network" text NOT NULL,
	"token_address" text NOT NULL,
	"market_bucket" text NOT NULL,
	"is_hafnir_launchpad" boolean DEFAULT false NOT NULL,
	"is_creator_token" boolean DEFAULT false NOT NULL,
	"trade_usd_amount" numeric(24, 8) NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_attribution_snapshot_execution_key_unique" UNIQUE("execution_key"),
	CONSTRAINT "trade_attr_bucket_chk" CHECK ("trade_attribution_snapshot"."market_bucket" IN ('spots', 'bonding', 'graduated'))
);
--> statement-breakpoint
CREATE TABLE "user_achievement" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"achievement_id" text NOT NULL,
	"source_ref" text,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_progression" (
	"user_id" text PRIMARY KEY NOT NULL,
	"total_xp" integer DEFAULT 0 NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_xp_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"user_id" text NOT NULL,
	"source_type" text NOT NULL,
	"source_ref" text NOT NULL,
	"xp_amount" integer NOT NULL,
	"awarded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_xp_ledger_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "referral_reward_ledger" DROP CONSTRAINT "referral_reward_ledger_threshold_chk";--> statement-breakpoint
ALTER TABLE "referral_reward_ledger" DROP CONSTRAINT "referral_reward_ledger_economics_chk";--> statement-breakpoint
ALTER TABLE "reward_payout_request" DROP CONSTRAINT "reward_payout_request_min_amount_chk";--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "payout_source" text DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "show_arena_stats" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "show_launchpad_history" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "show_activity_history" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "arena_mission_progress" ADD CONSTRAINT "arena_mission_progress_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_mission_progress" ADD CONSTRAINT "arena_mission_progress_campaign_id_arena_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."arena_campaign"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_points_ledger" ADD CONSTRAINT "arena_points_ledger_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_points_ledger" ADD CONSTRAINT "arena_points_ledger_campaign_id_arena_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."arena_campaign"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_quest_completion" ADD CONSTRAINT "arena_quest_completion_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_quest_completion" ADD CONSTRAINT "arena_quest_completion_quest_id_arena_special_quest_id_fk" FOREIGN KEY ("quest_id") REFERENCES "public"."arena_special_quest"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_quest_completion" ADD CONSTRAINT "arena_quest_completion_payout_request_id_reward_payout_request_id_fk" FOREIGN KEY ("payout_request_id") REFERENCES "public"."reward_payout_request"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_streak" ADD CONSTRAINT "arena_streak_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD CONSTRAINT "trade_attribution_snapshot_solana_execution_id_solana_trade_execution_id_fk" FOREIGN KEY ("solana_execution_id") REFERENCES "public"."solana_trade_execution"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD CONSTRAINT "trade_attribution_snapshot_evm_execution_id_evm_trade_execution_id_fk" FOREIGN KEY ("evm_execution_id") REFERENCES "public"."evm_trade_execution"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_attribution_snapshot" ADD CONSTRAINT "trade_attribution_snapshot_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_achievement" ADD CONSTRAINT "user_achievement_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_achievement" ADD CONSTRAINT "user_achievement_achievement_id_achievement_definition_id_fk" FOREIGN KEY ("achievement_id") REFERENCES "public"."achievement_definition"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_progression" ADD CONSTRAINT "user_progression_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_xp_ledger" ADD CONSTRAINT "user_xp_ledger_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "arena_mission_user_period_key_uidx" ON "arena_mission_progress" USING btree ("user_id","period_type","period_key","mission_key");--> statement-breakpoint
CREATE INDEX "arena_mission_user_period_idx" ON "arena_mission_progress" USING btree ("user_id","period_type","period_key");--> statement-breakpoint
CREATE INDEX "arena_points_user_awarded_idx" ON "arena_points_ledger" USING btree ("user_id","awarded_at");--> statement-breakpoint
CREATE INDEX "arena_points_day_idx" ON "arena_points_ledger" USING btree ("period_day_key","points");--> statement-breakpoint
CREATE INDEX "arena_points_week_idx" ON "arena_points_ledger" USING btree ("period_week_key","points");--> statement-breakpoint
CREATE INDEX "arena_points_campaign_idx" ON "arena_points_ledger" USING btree ("campaign_id","points");--> statement-breakpoint
CREATE UNIQUE INDEX "arena_quest_completion_user_quest_uidx" ON "arena_quest_completion" USING btree ("user_id","quest_id");--> statement-breakpoint
CREATE INDEX "arena_quest_completion_user_status_idx" ON "arena_quest_completion" USING btree ("user_id","claim_status");--> statement-breakpoint
CREATE INDEX "trade_attr_user_confirmed_idx" ON "trade_attribution_snapshot" USING btree ("user_id","confirmed_at");--> statement-breakpoint
CREATE INDEX "trade_attr_bucket_confirmed_idx" ON "trade_attribution_snapshot" USING btree ("market_bucket","confirmed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "user_achievement_user_ach_uidx" ON "user_achievement" USING btree ("user_id","achievement_id");--> statement-breakpoint
CREATE INDEX "user_xp_ledger_user_awarded_idx" ON "user_xp_ledger" USING btree ("user_id","awarded_at");--> statement-breakpoint
ALTER TABLE "referral_reward_ledger" ADD CONSTRAINT "referral_reward_ledger_threshold_chk" CHECK ("referral_reward_ledger"."qualifying_volume_usd" >= 0.00000000 AND "referral_reward_ledger"."threshold_usd" > 0.00000000);--> statement-breakpoint
ALTER TABLE "referral_reward_ledger" ADD CONSTRAINT "referral_reward_ledger_economics_chk" CHECK (("referral_reward_ledger"."economics_status" = 'unconfigured' AND "referral_reward_ledger"."reward_status" = 'awaiting_economics' AND "referral_reward_ledger"."reward_asset_symbol" IS NULL AND "referral_reward_ledger"."reward_amount" IS NULL) OR ("referral_reward_ledger"."economics_status" = 'configured' AND "referral_reward_ledger"."reward_status" IN ('earned', 'pending_review', 'approved', 'paid', 'rejected') AND ("referral_reward_ledger"."reward_amount" IS NULL OR ("referral_reward_ledger"."reward_amount" >= 0.00000000 AND "referral_reward_ledger"."reward_amount" <= 5.00000000))));--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_payout_source_chk" CHECK ("reward_payout_request"."payout_source" IN ('referral', 'campaign', 'general'));--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_min_amount_chk" CHECK ((("reward_payout_request"."payout_source" = 'referral' AND "reward_payout_request"."amount_usd" >= 5.00000000) OR ("reward_payout_request"."payout_source" <> 'referral' AND "reward_payout_request"."amount_usd" >= 25.00000000)) AND "reward_payout_request"."platform_fee_usd" = 0.00000000 AND "reward_payout_request"."net_amount_usd" = "reward_payout_request"."amount_usd");