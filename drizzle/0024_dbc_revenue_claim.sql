CREATE TABLE "dbc_revenue_claim" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"claim_type" text NOT NULL,
	"cluster" text NOT NULL,
	"pool_address" text NOT NULL,
	"position_address" text,
	"token_mint" text NOT NULL,
	"recipient_wallet" text NOT NULL,
	"quote_amount_raw" text NOT NULL,
	"base_amount_raw" text NOT NULL,
	"tx_signature" text NOT NULL,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dbc_revenue_claim_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "dbc_revenue_claim_tx_signature_unique" UNIQUE("tx_signature")
);
--> statement-breakpoint
CREATE INDEX "dbc_revenue_claim_cluster_type_idx" ON "dbc_revenue_claim" USING btree ("cluster","claim_type","confirmed_at");--> statement-breakpoint
CREATE INDEX "dbc_revenue_claim_pool_idx" ON "dbc_revenue_claim" USING btree ("pool_address","confirmed_at");
