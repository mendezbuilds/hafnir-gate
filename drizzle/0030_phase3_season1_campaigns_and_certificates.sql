CREATE TABLE "arena_mission_trade_event" (
	"id" text PRIMARY KEY NOT NULL,
	"execution_key" text NOT NULL,
	"mission_key" text NOT NULL,
	"user_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"period_type" text NOT NULL,
	"period_key" text NOT NULL,
	"trade_usd_amount" numeric(24, 8) NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "arena_streak_bonus_award" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"run_start_day" text NOT NULL,
	"highest_milestone_days" integer NOT NULL,
	"total_bonus_awarded" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_prize_award" (
	"id" text PRIMARY KEY NOT NULL,
	"campaign_id" text NOT NULL,
	"award_type" text NOT NULL,
	"rank" integer NOT NULL,
	"user_id" text NOT NULL,
	"token_address" text,
	"token_name" text,
	"season_points" integer,
	"eligible_volume_usd" numeric(24, 8) NOT NULL,
	"eligible_trade_count" integer DEFAULT 0 NOT NULL,
	"distinct_traders_count" integer,
	"flags_json" text,
	"amount_usd" numeric(24, 8) NOT NULL,
	"payout_asset" text DEFAULT 'USDC' NOT NULL,
	"payout_amount_raw" text NOT NULL,
	"destination_address" text,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"disqualify_reason" text,
	"tx_signature" text,
	"frozen_at" timestamp with time zone NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"disqualified_at" timestamp with time zone,
	"disqualified_by" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_prize_award_type_chk" CHECK ("campaign_prize_award"."award_type" IN ('trader_prize', 'creator_campaign')),
	CONSTRAINT "campaign_prize_award_status_chk" CHECK ("campaign_prize_award"."status" IN ('pending_review', 'approved', 'disqualified', 'paid')),
	CONSTRAINT "campaign_prize_award_amount_chk" CHECK ("campaign_prize_award"."amount_usd" > 0 AND "campaign_prize_award"."rank" >= 1),
	CONSTRAINT "campaign_prize_award_paid_tx_chk" CHECK ("campaign_prize_award"."status" <> 'paid' OR ("campaign_prize_award"."tx_signature" IS NOT NULL AND "campaign_prize_award"."paid_at" IS NOT NULL AND "campaign_prize_award"."destination_address" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "campaign_prize_certificate" (
	"id" text PRIMARY KEY NOT NULL,
	"award_id" text NOT NULL,
	"reference_id" text NOT NULL,
	"verification_code" text NOT NULL,
	"campaign_id" text NOT NULL,
	"user_id" text NOT NULL,
	"award_type" text NOT NULL,
	"title" text NOT NULL,
	"rank" integer NOT NULL,
	"token_name" text,
	"recipient_display_name" text NOT NULL,
	"amount_usd" numeric(24, 8) NOT NULL,
	"network" text DEFAULT 'solana' NOT NULL,
	"destination_address" text NOT NULL,
	"tx_signature" text NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_prize_certificate_award_id_unique" UNIQUE("award_id"),
	CONSTRAINT "campaign_prize_certificate_reference_id_unique" UNIQUE("reference_id"),
	CONSTRAINT "campaign_prize_certificate_verification_code_unique" UNIQUE("verification_code")
);
--> statement-breakpoint
ALTER TABLE "arena_campaign" DROP CONSTRAINT "arena_campaign_status_chk";--> statement-breakpoint
ALTER TABLE "arena_campaign" ADD COLUMN "eligible_volume_usd" numeric(24, 8);--> statement-breakpoint
ALTER TABLE "arena_campaign" ADD COLUMN "unlocked_pool_usd" numeric(24, 8);--> statement-breakpoint
ALTER TABLE "arena_campaign" ADD COLUMN "frozen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "arena_campaign" ADD COLUMN "frozen_by" text;--> statement-breakpoint
ALTER TABLE "arena_streak" ADD COLUMN "current_run_start_day" text;--> statement-breakpoint
ALTER TABLE "reward_payout_certificate" ADD COLUMN "reward_breakdown_json" text;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "reward_breakdown_json" text;--> statement-breakpoint
ALTER TABLE "arena_mission_trade_event" ADD CONSTRAINT "arena_mission_trade_event_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_mission_trade_event" ADD CONSTRAINT "arena_mission_trade_event_campaign_id_arena_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."arena_campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_streak_bonus_award" ADD CONSTRAINT "arena_streak_bonus_award_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_streak_bonus_award" ADD CONSTRAINT "arena_streak_bonus_award_campaign_id_arena_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."arena_campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_prize_award" ADD CONSTRAINT "campaign_prize_award_campaign_id_arena_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."arena_campaign"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_prize_award" ADD CONSTRAINT "campaign_prize_award_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_prize_award" ADD CONSTRAINT "campaign_prize_award_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_prize_award" ADD CONSTRAINT "campaign_prize_award_disqualified_by_user_id_fk" FOREIGN KEY ("disqualified_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_prize_certificate" ADD CONSTRAINT "campaign_prize_certificate_award_id_campaign_prize_award_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."campaign_prize_award"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_prize_certificate" ADD CONSTRAINT "campaign_prize_certificate_campaign_id_arena_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."arena_campaign"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_prize_certificate" ADD CONSTRAINT "campaign_prize_certificate_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "arena_mission_trade_exec_mission_uidx" ON "arena_mission_trade_event" USING btree ("execution_key","mission_key");--> statement-breakpoint
CREATE INDEX "arena_mission_trade_user_campaign_idx" ON "arena_mission_trade_event" USING btree ("user_id","campaign_id","confirmed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "arena_streak_bonus_user_camp_run_uidx" ON "arena_streak_bonus_award" USING btree ("user_id","campaign_id","run_start_day");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_prize_award_camp_type_rank_uidx" ON "campaign_prize_award" USING btree ("campaign_id","award_type","rank");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_prize_award_tx_sig_uidx" ON "campaign_prize_award" USING btree ("tx_signature") WHERE "campaign_prize_award"."tx_signature" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "campaign_prize_award_user_idx" ON "campaign_prize_award" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "campaign_prize_cert_user_idx" ON "campaign_prize_certificate" USING btree ("user_id","issued_at");--> statement-breakpoint
ALTER TABLE "arena_campaign" ADD CONSTRAINT "arena_campaign_frozen_by_user_id_fk" FOREIGN KEY ("frozen_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arena_campaign" ALTER COLUMN "status" SET DEFAULT 'not_scheduled';--> statement-breakpoint
ALTER TABLE "arena_campaign" ALTER COLUMN "starts_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "arena_campaign" ALTER COLUMN "ends_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "arena_campaign" ADD CONSTRAINT "arena_campaign_status_chk" CHECK ("arena_campaign"."status" IN ('not_scheduled', 'upcoming', 'active', 'ended', 'frozen'));--> statement-breakpoint
ALTER TABLE "arena_campaign" ADD CONSTRAINT "arena_campaign_dates_chk" CHECK (("arena_campaign"."status" = 'not_scheduled' AND "arena_campaign"."starts_at" IS NULL AND "arena_campaign"."ends_at" IS NULL) OR ("arena_campaign"."status" <> 'not_scheduled' AND "arena_campaign"."starts_at" IS NOT NULL AND "arena_campaign"."ends_at" IS NOT NULL));--> statement-breakpoint
UPDATE "arena_campaign"
SET "status" = 'not_scheduled', "starts_at" = NULL, "ends_at" = NULL
WHERE "id" = 'camp_season_1' AND "frozen_at" IS NULL;--> statement-breakpoint
UPDATE "arena_special_quest"
SET "is_active" = false
WHERE "id" IN ('quest_graduated_15k', 'quest_spots_10k', 'quest_spots_20k', 'quest_token_creation');--> statement-breakpoint
ALTER TABLE "public"."arena_mission_trade_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."arena_streak_bonus_award" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."campaign_prize_award" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."campaign_prize_certificate" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "public"."arena_mission_trade_event", "public"."arena_streak_bonus_award", "public"."campaign_prize_award", "public"."campaign_prize_certificate" FROM PUBLIC;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE "public"."arena_mission_trade_event", "public"."arena_streak_bonus_award", "public"."campaign_prize_award", "public"."campaign_prize_certificate" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE "public"."arena_mission_trade_event", "public"."arena_streak_bonus_award", "public"."campaign_prize_award", "public"."campaign_prize_certificate" FROM authenticated';
  END IF;
END $$;