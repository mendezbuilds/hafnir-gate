ALTER TABLE "native_token_launch" ADD COLUMN "category" text DEFAULT 'community_meme' NOT NULL;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "website_url" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "x_url" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "telegram_url" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "discord_url" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "initial_buy_amount" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "graduation_threshold" text;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD COLUMN "authorities_revoked" boolean DEFAULT true NOT NULL;