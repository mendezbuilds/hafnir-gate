CREATE TABLE "evm_trade_execution" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"tx_hash" text,
	"approval_tx_hash" text,
	"network" text DEFAULT 'robinhood' NOT NULL,
	"chain_id" integer DEFAULT 4663 NOT NULL,
	"venue" text DEFAULT 'uniswap_v3' NOT NULL,
	"user_wallet" text NOT NULL,
	"token_address" text NOT NULL,
	"pool_address" text,
	"fee_tier" integer NOT NULL,
	"direction" text NOT NULL,
	"input_token" text NOT NULL,
	"output_token" text NOT NULL,
	"expected_input_amount" text NOT NULL,
	"expected_output_amount" text NOT NULL,
	"min_output_amount" text NOT NULL,
	"actual_input_amount" text,
	"actual_output_amount" text,
	"hafnir_fee_bps" integer DEFAULT 100 NOT NULL,
	"expected_fee_eth" text NOT NULL,
	"on_chain_fee_eth" text,
	"fee_asset" text DEFAULT 'ETH' NOT NULL,
	"fee_router_address" text NOT NULL,
	"fee_recipient" text NOT NULL,
	"slippage_bps" integer NOT NULL,
	"price_impact_pct" text,
	"deadline" integer NOT NULL,
	"execution_status" text DEFAULT 'prepared' NOT NULL,
	"confirmation_status" text DEFAULT 'unconfirmed' NOT NULL,
	"reconciliation_status" text DEFAULT 'pending' NOT NULL,
	"block_number" text,
	"error_message" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"submitted_at" timestamp,
	"confirmed_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "evm_trade_execution_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "evm_trade_execution_tx_hash_unique" UNIQUE("tx_hash")
);
--> statement-breakpoint
ALTER TABLE "evm_trade_execution" ADD CONSTRAINT "evm_trade_execution_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "evm_trade_exec_user_ts_idx" ON "evm_trade_execution" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "evm_trade_exec_wallet_ts_idx" ON "evm_trade_execution" USING btree ("user_wallet","created_at");--> statement-breakpoint
CREATE INDEX "evm_trade_exec_status_idx" ON "evm_trade_execution" USING btree ("execution_status","reconciliation_status");--> statement-breakpoint
CREATE INDEX "evm_trade_exec_chain_token_idx" ON "evm_trade_execution" USING btree ("chain_id","token_address");