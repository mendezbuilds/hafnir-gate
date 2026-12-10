CREATE TABLE "reward_notification_cycle" (
	"user_id" text PRIMARY KEY NOT NULL,
	"is_currently_eligible" boolean DEFAULT false NOT NULL,
	"last_notified_cycle_at" timestamp,
	"last_eligible_balance_usd" numeric(24, 8),
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reward_payout_certificate" (
	"id" text PRIMARY KEY NOT NULL,
	"payout_request_id" text NOT NULL,
	"reference_id" text NOT NULL,
	"verification_code" text NOT NULL,
	"user_id" text NOT NULL,
	"recipient_display_name" text NOT NULL,
	"amount_usd" numeric(24, 8) NOT NULL,
	"reward_category" text NOT NULL,
	"network" text NOT NULL,
	"destination_address" text NOT NULL,
	"tx_signature" text NOT NULL,
	"issued_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "reward_payout_certificate_payout_request_id_unique" UNIQUE("payout_request_id"),
	CONSTRAINT "reward_payout_certificate_reference_id_unique" UNIQUE("reference_id"),
	CONSTRAINT "reward_payout_certificate_verification_code_unique" UNIQUE("verification_code")
);
--> statement-breakpoint
CREATE TABLE "reward_payout_event" (
	"id" text PRIMARY KEY NOT NULL,
	"payout_request_id" text NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"tx_signature" text,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reward_payout_request" (
	"id" text PRIMARY KEY NOT NULL,
	"reference_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"user_id" text NOT NULL,
	"network" text NOT NULL,
	"destination_type" text NOT NULL,
	"destination_address" text NOT NULL,
	"destination_address_normalized" text NOT NULL,
	"wallet_identity_id" text,
	"amount_usd" numeric(24, 8) NOT NULL,
	"platform_fee_usd" numeric(24, 8) DEFAULT '0.00000000' NOT NULL,
	"net_amount_usd" numeric(24, 8) NOT NULL,
	"network_fee_note" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"tx_signature" text,
	"failure_reason" text,
	"requested_at" timestamp DEFAULT now() NOT NULL,
	"processing_at" timestamp,
	"paid_at" timestamp,
	"failed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "reward_payout_request_reference_id_unique" UNIQUE("reference_id"),
	CONSTRAINT "reward_payout_request_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "reward_payout_request_network_chk" CHECK ("reward_payout_request"."network" IN ('solana', 'robinhood')),
	CONSTRAINT "reward_payout_request_dest_type_chk" CHECK ("reward_payout_request"."destination_type" IN ('connected', 'external')),
	CONSTRAINT "reward_payout_request_status_chk" CHECK ("reward_payout_request"."status" IN ('requested', 'processing', 'paid', 'failed')),
	CONSTRAINT "reward_payout_request_min_amount_chk" CHECK ("reward_payout_request"."amount_usd" >= 25.00000000 AND "reward_payout_request"."platform_fee_usd" = 0.00000000 AND "reward_payout_request"."net_amount_usd" = "reward_payout_request"."amount_usd"),
	CONSTRAINT "reward_payout_request_paid_tx_chk" CHECK ("reward_payout_request"."status" <> 'paid' OR ("reward_payout_request"."tx_signature" IS NOT NULL AND "reward_payout_request"."paid_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "reward_notification_cycle" ADD CONSTRAINT "reward_notification_cycle_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_payout_certificate" ADD CONSTRAINT "reward_payout_certificate_payout_request_id_reward_payout_request_id_fk" FOREIGN KEY ("payout_request_id") REFERENCES "public"."reward_payout_request"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_payout_certificate" ADD CONSTRAINT "reward_payout_certificate_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_payout_event" ADD CONSTRAINT "reward_payout_event_payout_request_id_reward_payout_request_id_fk" FOREIGN KEY ("payout_request_id") REFERENCES "public"."reward_payout_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_payout_request" ADD CONSTRAINT "reward_payout_request_wallet_identity_id_wallet_identity_id_fk" FOREIGN KEY ("wallet_identity_id") REFERENCES "public"."wallet_identity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reward_payout_certificate_user_idx" ON "reward_payout_certificate" USING btree ("user_id","issued_at");--> statement-breakpoint
CREATE INDEX "reward_payout_event_request_idx" ON "reward_payout_event" USING btree ("payout_request_id","created_at");--> statement-breakpoint
CREATE INDEX "reward_payout_request_user_status_idx" ON "reward_payout_request" USING btree ("user_id","status","requested_at");