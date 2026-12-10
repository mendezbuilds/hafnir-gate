ALTER TABLE "solana_trade_execution" ADD COLUMN "swap_mode" text;--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD COLUMN "fee_mint" text;--> statement-breakpoint
ALTER TABLE "solana_trade_execution" ADD COLUMN "prepared_message_hash" text;