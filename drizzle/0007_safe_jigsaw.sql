ALTER TABLE "native_token_launch" ALTER COLUMN "asset_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ALTER COLUMN "tx_signature" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ALTER COLUMN "launch_status" SET DEFAULT 'draft';--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "launch_provider" text NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "token_mint_address" text NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "token_name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "token_symbol" text NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "decimals" integer DEFAULT 9 NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "image_url" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "metadata_uri" text NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "initial_supply" text NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "initial_liquidity" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "quote_mint_address" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "quote_symbol" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "pool_address" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "curve_address" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "error_message" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "confirmed_at" timestamp;--> statement-breakpoint
CREATE UNIQUE INDEX "native_token_launch_network_mint_uidx" ON "native_token_launch" USING btree ("network","token_mint_address");--> statement-breakpoint
CREATE INDEX "native_token_launch_user_idx" ON "native_token_launch" USING btree ("creator_user_id","created_at");