ALTER TABLE "user" ADD COLUMN "account_status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "platform_role" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "can_trade" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "can_create_tokens" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "bio" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "website_url" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "x_handle" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "is_public_profile" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "user_account_status_idx" ON "user" USING btree ("account_status");--> statement-breakpoint
CREATE INDEX "user_platform_role_idx" ON "user" USING btree ("platform_role");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_account_status_chk" CHECK ("user"."account_status" IN ('active', 'restricted', 'suspended'));--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_platform_role_chk" CHECK ("user"."platform_role" IN ('user', 'moderator', 'admin'));