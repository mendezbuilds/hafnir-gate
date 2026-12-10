CREATE TABLE "solana_trade_execution" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"tx_signature" text,
	"network" text DEFAULT 'solana' NOT NULL,
	"venue" text DEFAULT 'jupiter' NOT NULL,
	"user_wallet" text NOT NULL,
	"token_mint" text NOT NULL,
	"direction" text NOT NULL,
	"input_mint" text NOT NULL,
	"output_mint" text NOT NULL,
	"input_amount" text NOT NULL,
	"output_amount" text NOT NULL,
	"gross_sol_amount" text NOT NULL,
	"hafnir_fee_bps" integer DEFAULT 100 NOT NULL,
	"hafnir_fee_amount" text NOT NULL,
	"fee_asset" text DEFAULT 'WSOL' NOT NULL,
	"fee_recipient" text NOT NULL,
	"fee_account" text NOT NULL,
	"slippage_bps" integer NOT NULL,
	"price_impact_pct" text,
	"execution_status" text DEFAULT 'prepared' NOT NULL,
	"confirmation_status" text DEFAULT 'unconfirmed' NOT NULL,
	"reconciliation_status" text DEFAULT 'pending' NOT NULL,
	"on_chain_fee_delta" text,
	"error_message" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"submitted_at" timestamp,
	"confirmed_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "solana_trade_execution_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "solana_trade_execution_tx_signature_unique" UNIQUE("tx_signature")
);
--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD CONSTRAINT "solana_trade_execution_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "solana_trade_exec_user_ts_idx" ON "solana_trade_execution" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "solana_trade_exec_wallet_ts_idx" ON "solana_trade_execution" USING btree ("user_wallet","created_at");--> statement-breakpoint
CREATE INDEX "solana_trade_exec_status_idx" ON "solana_trade_execution" USING btree ("execution_status","reconciliation_status");