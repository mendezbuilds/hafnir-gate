CREATE TABLE "wallet_identity" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"chain_family" text NOT NULL,
	"chain_id" text NOT NULL,
	"address" text NOT NULL,
	"address_normalized" text NOT NULL,
	"wallet_provider" text NOT NULL,
	"label" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"verified_at" timestamp DEFAULT now() NOT NULL,
	"last_used_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallet_nonce" (
	"id" text PRIMARY KEY NOT NULL,
	"nonce" text NOT NULL,
	"chain_family" text NOT NULL,
	"chain_id" text NOT NULL,
	"address_normalized" text NOT NULL,
	"purpose" text NOT NULL,
	"message" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_nonce_nonce_unique" UNIQUE("nonce")
);
--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "username" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "username_normalized" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "onboarding_completed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "wallet_identity" ADD CONSTRAINT "wallet_identity_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_identity_chain_address_uidx" ON "wallet_identity" USING btree ("chain_family","address_normalized");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_username_normalized_unique" UNIQUE("username_normalized");