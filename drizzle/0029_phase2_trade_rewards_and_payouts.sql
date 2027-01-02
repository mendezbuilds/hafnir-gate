CREATE TABLE "trade_reward_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"fee_ledger_id" text NOT NULL,
	"reward_type" text NOT NULL,
	"user_id" text NOT NULL,
	"network" text NOT NULL,
	"token_address" text NOT NULL,
	"fee_asset_address" text NOT NULL,
	"fee_asset_symbol" text NOT NULL,
	"fee_asset_decimals" integer NOT NULL,
	"source_fee_amount_raw" text NOT NULL,
	"share_bps" integer NOT NULL,
	"reward_asset_amount_raw" text NOT NULL,
	"usd_valuation_status" text DEFAULT 'unavailable' NOT NULL,
	"fee_asset_price_usd" numeric(24, 8),
	"reward_usd_amount" numeric(24, 8),
	"status" text DEFAULT 'pending' NOT NULL,
	"hold_reason" text,
	"confirmed_at" timestamp NOT NULL,
	"valued_at" timestamp,
	"reviewed_by" text,
	"reviewed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "trade_reward_ledger_type_chk" CHECK ("trade_reward_ledger"."reward_type" IN ('cashback', 'creator', 'referrer')),
	CONSTRAINT "trade_reward_ledger_network_chk" CHECK ("trade_reward_ledger"."network" IN ('solana', 'robinhood')),
	CONSTRAINT "trade_reward_ledger_share_bps_chk" CHECK ("trade_reward_ledger"."share_bps" IN (500, 2000, 2500)),
	CONSTRAINT "trade_reward_ledger_status_chk" CHECK ("trade_reward_ledger"."status" IN ('pending', 'available', 'held_review', 'rejected')),
	CONSTRAINT "trade_reward_ledger_raw_chk" CHECK ("trade_reward_ledger"."source_fee_amount_raw" ~ '^[1-9][0-9]*$' AND "trade_reward_ledger"."reward_asset_amount_raw" ~ '^[0-9]+$'),
	CONSTRAINT "trade_reward_ledger_valuation_chk" CHECK (("trade_reward_ledger"."usd_valuation_status" = 'unavailable' AND "trade_reward_ledger"."fee_asset_price_usd" IS NULL AND "trade_reward_ledger"."reward_usd_amount" IS NULL AND "trade_reward_ledger"."valued_at" IS NULL) OR ("trade_reward_ledger"."usd_valuation_status" = 'available' AND "trade_reward_ledger"."fee_asset_price_usd" IS NOT NULL AND "trade_reward_ledger"."reward_usd_amount" IS NOT NULL AND "trade_reward_ledger"."valued_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "reward_payout_request" DROP CONSTRAINT "reward_payout_request_status_chk";--> statement-breakpoint
ALTER TABLE "reward_payout_request" DROP CONSTRAINT "reward_payout_request_payout_source_chk";--> statement-breakpoint
ALTER TABLE "reward_payout_request" DROP CONSTRAINT "reward_payout_request_min_amount_chk";--> statement-breakpoint
ALTER TABLE "reward_payout_request" ALTER COLUMN "payout_source" SET DEFAULT 'combined';--> statement-breakpoint
ALTER TABLE "reward_payout_certificate" ADD COLUMN "reward_types_summary" text;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "payout_asset" text DEFAULT 'USDC' NOT NULL;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "payout_asset_mint" text;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "payout_amount_raw" text;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "reward_types_summary" text;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "approved_at" timestamp;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "rejected_at" timestamp;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD COLUMN "rejected_by" text;--> statement-breakpoint
ALTER TABLE "trade_reward_ledger" ADD CONSTRAINT "trade_reward_ledger_fee_ledger_id_platform_fee_ledger_id_fk" FOREIGN KEY ("fee_ledger_id") REFERENCES "public"."platform_fee_ledger"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_reward_ledger" ADD CONSTRAINT "trade_reward_ledger_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_reward_ledger" ADD CONSTRAINT "trade_reward_ledger_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trade_reward_ledger_fee_type_uidx" ON "trade_reward_ledger" USING btree ("fee_ledger_id","reward_type");--> statement-breakpoint
CREATE INDEX "trade_reward_ledger_user_status_idx" ON "trade_reward_ledger" USING btree ("user_id","status","confirmed_at");--> statement-breakpoint
CREATE INDEX "trade_reward_ledger_status_val_idx" ON "trade_reward_ledger" USING btree ("status","usd_valuation_status");--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_rejected_by_user_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reward_payout_request_tx_sig_uidx" ON "reward_payout_request" USING btree ("tx_signature") WHERE "reward_payout_request"."tx_signature" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_status_chk" CHECK ("reward_payout_request"."status" IN ('requested', 'approved', 'processing', 'paid', 'rejected', 'failed'));--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_payout_source_chk" CHECK ("reward_payout_request"."payout_source" IN ('combined', 'referral', 'campaign', 'general'));--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_min_amount_chk" CHECK ("reward_payout_request"."amount_usd" >= 5.00000000 AND "reward_payout_request"."platform_fee_usd" = 0.00000000 AND "reward_payout_request"."net_amount_usd" = "reward_payout_request"."amount_usd");--> statement-breakpoint
ALTER TABLE "public"."trade_reward_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "public"."trade_reward_ledger" FROM PUBLIC;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE "public"."trade_reward_ledger" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE "public"."trade_reward_ledger" FROM authenticated';
  END IF;
END $$;