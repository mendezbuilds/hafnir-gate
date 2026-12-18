ALTER TABLE "platform_fee_ledger" DROP CONSTRAINT "platform_fee_ledger_exec_ref_chk";--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" DROP CONSTRAINT "platform_fee_ledger_net_exec_chk";--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "setup_tx_signature" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "initial_buy_tx_signature" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "creation_fee_tx_hash" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "creation_fee_amount_wei" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "creation_fee_eth_price_usd" numeric(24, 8);--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "creation_fee_usd_amount" numeric(24, 8);--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "creation_fee_recipient" text;--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD COLUMN "launch_id" text;--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_launch_id_native_token_launch_id_fk" FOREIGN KEY ("launch_id") REFERENCES "public"."native_token_launch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD CONSTRAINT "native_token_launch_setup_tx_signature_unique" UNIQUE("setup_tx_signature");--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD CONSTRAINT "native_token_launch_initial_buy_tx_signature_unique" UNIQUE("initial_buy_tx_signature");--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD CONSTRAINT "native_token_launch_creation_fee_tx_hash_unique" UNIQUE("creation_fee_tx_hash");--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_launch_id_unique" UNIQUE("launch_id");--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_exec_ref_chk" CHECK ((("platform_fee_ledger"."solana_execution_id" IS NOT NULL)::int + ("platform_fee_ledger"."evm_execution_id" IS NOT NULL)::int + ("platform_fee_ledger"."launch_id" IS NOT NULL)::int) = 1);--> statement-breakpoint
ALTER TABLE "platform_fee_ledger" ADD CONSTRAINT "platform_fee_ledger_net_exec_chk" CHECK (("platform_fee_ledger"."network" = 'solana' AND (("platform_fee_ledger"."solana_execution_id" IS NOT NULL AND "platform_fee_ledger"."evm_execution_id" IS NULL AND "platform_fee_ledger"."launch_id" IS NULL) OR ("platform_fee_ledger"."launch_id" IS NOT NULL AND "platform_fee_ledger"."solana_execution_id" IS NULL AND "platform_fee_ledger"."evm_execution_id" IS NULL))) OR ("platform_fee_ledger"."network" = 'robinhood' AND (("platform_fee_ledger"."evm_execution_id" IS NOT NULL AND "platform_fee_ledger"."solana_execution_id" IS NULL AND "platform_fee_ledger"."launch_id" IS NULL) OR ("platform_fee_ledger"."launch_id" IS NOT NULL AND "platform_fee_ledger"."solana_execution_id" IS NULL AND "platform_fee_ledger"."evm_execution_id" IS NULL))));