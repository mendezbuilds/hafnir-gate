ALTER TABLE "evm_trade_execution" ADD COLUMN "product_category" text DEFAULT 'spot' NOT NULL;--> statement-breakpoint
ALTER TABLE "evm_trade_execution" ADD COLUMN "usd_valuation_status" text DEFAULT 'unavailable' NOT NULL;--> statement-breakpoint
ALTER TABLE "evm_trade_execution" ADD COLUMN "trade_usd_amount" numeric(24, 8);--> statement-breakpoint
ALTER TABLE "evm_trade_execution" ADD COLUMN "valuation_source" text;--> statement-breakpoint
ALTER TABLE "evm_trade_execution" ADD COLUMN "valued_at" timestamp;--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD COLUMN "product_category" text DEFAULT 'spot' NOT NULL;--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD COLUMN "usd_valuation_status" text DEFAULT 'unavailable' NOT NULL;--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD COLUMN "trade_usd_amount" numeric(24, 8);--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD COLUMN "valuation_source" text;--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD COLUMN "valued_at" timestamp;--> statement-breakpoint
CREATE INDEX "evm_trade_exec_user_cat_ts_idx" ON "evm_trade_execution" USING btree ("user_id","product_category","confirmed_at");--> statement-breakpoint
CREATE INDEX "rate_limit_last_request_idx" ON "rate_limit" USING btree ("last_request");--> statement-breakpoint
CREATE INDEX "solana_trade_exec_user_cat_ts_idx" ON "solana_trade_execution" USING btree ("user_id","product_category","confirmed_at");--> statement-breakpoint
ALTER TABLE "evm_trade_execution" ADD CONSTRAINT "evm_trade_exec_product_cat_chk" CHECK ("evm_trade_execution"."product_category" IN ('spot', 'trench', 'perp'));--> statement-breakpoint
ALTER TABLE "evm_trade_execution" ADD CONSTRAINT "evm_trade_exec_valuation_chk" CHECK (("evm_trade_execution"."usd_valuation_status" = 'unavailable' AND "evm_trade_execution"."trade_usd_amount" IS NULL AND "evm_trade_execution"."valuation_source" IS NULL AND "evm_trade_execution"."valued_at" IS NULL) OR ("evm_trade_execution"."usd_valuation_status" = 'available' AND "evm_trade_execution"."trade_usd_amount" IS NOT NULL AND "evm_trade_execution"."valuation_source" IS NOT NULL AND "evm_trade_execution"."valued_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD CONSTRAINT "solana_trade_exec_product_cat_chk" CHECK ("solana_trade_execution"."product_category" IN ('spot', 'trench', 'perp'));--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD CONSTRAINT "solana_trade_exec_valuation_chk" CHECK (("solana_trade_execution"."usd_valuation_status" = 'unavailable' AND "solana_trade_execution"."trade_usd_amount" IS NULL AND "solana_trade_execution"."valuation_source" IS NULL AND "solana_trade_execution"."valued_at" IS NULL) OR ("solana_trade_execution"."usd_valuation_status" = 'available' AND "solana_trade_execution"."trade_usd_amount" IS NOT NULL AND "solana_trade_execution"."valuation_source" IS NOT NULL AND "solana_trade_execution"."valued_at" IS NOT NULL));