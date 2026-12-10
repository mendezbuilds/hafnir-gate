CREATE TABLE "platform_fee_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"network" text NOT NULL,
	"chain_id" integer,
	"product_category" text NOT NULL,
	"venue" text NOT NULL,
	"solana_execution_id" text,
	"evm_execution_id" text,
	"tx_reference" text NOT NULL,
	"event_name" text,
	"event_log_index" integer,
	"token_address" text NOT NULL,
	"direction" text NOT NULL,
	"fee_asset_address" text NOT NULL,
	"fee_asset_symbol" text NOT NULL,
	"fee_asset_decimals" integer NOT NULL,
	"fee_bps" integer NOT NULL,
	"fee_amount_raw" text NOT NULL,
	"fee_recipient" text NOT NULL,
	"fee_account" text,
	"usd_valuation_status" text DEFAULT 'unavailable' NOT NULL,
	"fee_asset_price_usd" numeric(24, 8),
	"fee_usd_amount" numeric(24, 8),
	"valuation_source" text,
	"valued_at" timestamp,
	"trader_user_id" text NOT NULL,
	"trader_wallet" text NOT NULL,
	"creator_user_id" text,
	"creator_wallet" text,
	"referrer_user_id" text,
	"attribution_status" text DEFAULT 'trader_only' NOT NULL,
	"reconciliation_status" text NOT NULL,
	"confirmed_at" timestamp NOT NULL,
	"reconciled_at" timestamp DEFAULT now() NOT NULL,
	"audit_metadata" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "platform_fee_ledger_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "platform_fee_ledger_solana_execution_id_unique" UNIQUE("solana_execution_id"),
	CONSTRAINT "platform_fee_ledger_evm_execution_id_unique" UNIQUE("evm_execution_id"),
	CONSTRAINT "platform_fee_ledger_exec_ref_chk" CHECK ((("platform_fee_ledger"."solana_execution_id" IS NOT NULL)::int + ("platform_fee_ledger"."evm_execution_id" IS NOT NULL)::int) = 1)
);
--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_solana_execution_id_solana_trade_execution_id_fk" FOREIGN KEY ("solana_execution_id") REFERENCES "public"."solana_trade_execution"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_evm_execution_id_evm_trade_execution_id_fk" FOREIGN KEY ("evm_execution_id") REFERENCES "public"."evm_trade_execution"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_trader_user_id_user_id_fk" FOREIGN KEY ("trader_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_creator_user_id_user_id_fk" FOREIGN KEY ("creator_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_referrer_user_id_user_id_fk" FOREIGN KEY ("referrer_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_fee_ledger_net_cat_ts_idx" ON "platform_fee_ledger" USING btree ("network","product_category","confirmed_at");--> statement-breakpoint
CREATE INDEX "platform_fee_ledger_trader_ts_idx" ON "platform_fee_ledger" USING btree ("trader_user_id","confirmed_at");--> statement-breakpoint
CREATE INDEX "platform_fee_ledger_creator_ts_idx" ON "platform_fee_ledger" USING btree ("creator_user_id","confirmed_at");--> statement-breakpoint
CREATE INDEX "platform_fee_ledger_referrer_ts_idx" ON "platform_fee_ledger" USING btree ("referrer_user_id","confirmed_at");--> statement-breakpoint
CREATE INDEX "platform_fee_ledger_tx_ref_idx" ON "platform_fee_ledger" USING btree ("network","tx_reference");