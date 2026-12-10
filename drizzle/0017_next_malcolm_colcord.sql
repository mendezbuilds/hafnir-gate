CREATE TABLE "referral_attribution" (
	"id" text PRIMARY KEY NOT NULL,
	"referrer_user_id" text NOT NULL,
	"referred_user_id" text NOT NULL,
	"referral_code_id" text NOT NULL,
	"referral_code_used" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"attributed_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "referral_attribution_referred_user_id_unique" UNIQUE("referred_user_id"),
	CONSTRAINT "referral_attribution_no_self_chk" CHECK ("referral_attribution"."referrer_user_id" <> "referral_attribution"."referred_user_id"),
	CONSTRAINT "referral_attribution_status_chk" CHECK ("referral_attribution"."status" IN ('active', 'revoked'))
);
--> statement-breakpoint
CREATE TABLE "referral_code" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"code" text NOT NULL,
	"code_normalized" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "referral_code_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "referral_code_code_unique" UNIQUE("code"),
	CONSTRAINT "referral_code_code_normalized_unique" UNIQUE("code_normalized")
);
--> statement-breakpoint
CREATE TABLE "referral_reward_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"attribution_id" text NOT NULL,
	"referrer_user_id" text NOT NULL,
	"referred_user_id" text NOT NULL,
	"qualifying_volume_usd" numeric(24, 8) NOT NULL,
	"threshold_usd" numeric(24, 8) DEFAULT '10000.00000000' NOT NULL,
	"economics_status" text DEFAULT 'unconfigured' NOT NULL,
	"reward_status" text DEFAULT 'awaiting_economics' NOT NULL,
	"reward_asset_symbol" text,
	"reward_amount" numeric(24, 8),
	"qualified_at" timestamp NOT NULL,
	"approved_at" timestamp,
	"paid_at" timestamp,
	"rejected_at" timestamp,
	"payout_reference" text,
	"audit_metadata" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "referral_reward_ledger_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "referral_reward_ledger_attribution_id_unique" UNIQUE("attribution_id"),
	CONSTRAINT "referral_reward_ledger_referred_user_id_unique" UNIQUE("referred_user_id"),
	CONSTRAINT "referral_reward_ledger_no_self_chk" CHECK ("referral_reward_ledger"."referrer_user_id" <> "referral_reward_ledger"."referred_user_id"),
	CONSTRAINT "referral_reward_ledger_threshold_chk" CHECK ("referral_reward_ledger"."qualifying_volume_usd" >= "referral_reward_ledger"."threshold_usd"),
	CONSTRAINT "referral_reward_ledger_economics_chk" CHECK (("referral_reward_ledger"."economics_status" = 'unconfigured' AND "referral_reward_ledger"."reward_status" = 'awaiting_economics' AND "referral_reward_ledger"."reward_asset_symbol" IS NULL AND "referral_reward_ledger"."reward_amount" IS NULL) OR ("referral_reward_ledger"."economics_status" = 'configured' AND "referral_reward_ledger"."reward_status" IN ('earned', 'pending_review', 'approved', 'paid', 'rejected')))
);
--> statement-breakpoint
ALTER TABLE "referral_attribution" ADD CONSTRAINT "referral_attribution_referrer_user_id_user_id_fk" FOREIGN KEY ("referrer_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_attribution" ADD CONSTRAINT "referral_attribution_referred_user_id_user_id_fk" FOREIGN KEY ("referred_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_attribution" ADD CONSTRAINT "referral_attribution_referral_code_id_referral_code_id_fk" FOREIGN KEY ("referral_code_id") REFERENCES "public"."referral_code"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_code" ADD CONSTRAINT "referral_code_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward_ledger" ADD CONSTRAINT "referral_reward_ledger_attribution_id_referral_attribution_id_fk" FOREIGN KEY ("attribution_id") REFERENCES "public"."referral_attribution"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward_ledger" ADD CONSTRAINT "referral_reward_ledger_referrer_user_id_user_id_fk" FOREIGN KEY ("referrer_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward_ledger" ADD CONSTRAINT "referral_reward_ledger_referred_user_id_user_id_fk" FOREIGN KEY ("referred_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "referral_attribution_referrer_ts_idx" ON "referral_attribution" USING btree ("referrer_user_id","attributed_at");--> statement-breakpoint
CREATE INDEX "referral_reward_ledger_referrer_status_idx" ON "referral_reward_ledger" USING btree ("referrer_user_id","reward_status","qualified_at");