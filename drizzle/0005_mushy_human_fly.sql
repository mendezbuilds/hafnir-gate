CREATE TABLE "ingestion_event" (
	"id" text PRIMARY KEY NOT NULL,
	"event_key" text NOT NULL,
	"network" text NOT NULL,
	"source" text NOT NULL,
	"tx_signature" text,
	"event_timestamp" timestamp NOT NULL,
	"processed_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ingestion_event_event_key_unique" UNIQUE("event_key")
);
--> statement-breakpoint
CREATE TABLE "market_asset" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"address" text NOT NULL,
	"address_normalized" text NOT NULL,
	"canonical_id" text NOT NULL,
	"name" text NOT NULL,
	"symbol" text NOT NULL,
	"decimals" integer,
	"logo_url" text,
	"metadata_uri" text,
	"origin" text DEFAULT 'unknown' NOT NULL,
	"launch_platform" text,
	"mint_authority" text,
	"freeze_authority" text,
	"verification_status" text DEFAULT 'discovered' NOT NULL,
	"risk_status" text DEFAULT 'unassessed' NOT NULL,
	"tradability_status" text DEFAULT 'unverified' NOT NULL,
	"price_usd" double precision,
	"liquidity_usd" double precision,
	"volume_24h_usd" double precision,
	"change_24h_pct" double precision,
	"bonding_curve_progress_pct" double precision,
	"graduated" boolean DEFAULT false NOT NULL,
	"primary_pool_address" text,
	"provider_source" text,
	"token_created_at" timestamp,
	"first_discovered_at" timestamp DEFAULT now() NOT NULL,
	"last_metadata_updated_at" timestamp,
	"last_market_data_updated_at" timestamp,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "market_asset_canonical_id_unique" UNIQUE("canonical_id")
);
--> statement-breakpoint
CREATE TABLE "market_pool" (
	"id" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"pool_address" text NOT NULL,
	"pool_address_normalized" text NOT NULL,
	"base_asset_id" text NOT NULL,
	"quote_asset_id" text,
	"quote_symbol" text NOT NULL,
	"quote_address" text NOT NULL,
	"dex_id" text NOT NULL,
	"fee_tier_bps" integer,
	"price_usd" double precision,
	"liquidity_usd" double precision,
	"volume_24h_usd" double precision,
	"pool_created_at" timestamp,
	"first_observed_at" timestamp DEFAULT now() NOT NULL,
	"last_observed_at" timestamp DEFAULT now() NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"provider_source" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "native_token_launch" (
	"id" text PRIMARY KEY NOT NULL,
	"asset_id" text NOT NULL,
	"creator_user_id" text,
	"creator_wallet" text NOT NULL,
	"network" text NOT NULL,
	"launch_mechanism" text NOT NULL,
	"launch_platform" text DEFAULT 'hafnir' NOT NULL,
	"tx_signature" text NOT NULL,
	"launch_status" text DEFAULT 'pending' NOT NULL,
	"graduated" boolean DEFAULT false NOT NULL,
	"graduated_pool_address" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "native_token_launch_tx_signature_unique" UNIQUE("tx_signature")
);
--> statement-breakpoint
ALTER TABLE "market_pool" ADD CONSTRAINT "market_pool_base_asset_id_market_asset_id_fk" FOREIGN KEY ("base_asset_id") REFERENCES "public"."market_asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_pool" ADD CONSTRAINT "market_pool_quote_asset_id_market_asset_id_fk" FOREIGN KEY ("quote_asset_id") REFERENCES "public"."market_asset"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD CONSTRAINT "native_token_launch_asset_id_market_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."market_asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "native_token_launch" ADD CONSTRAINT "native_token_launch_creator_user_id_user_id_fk" FOREIGN KEY ("creator_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ingestion_event_network_ts_idx" ON "ingestion_event" USING btree ("network","event_timestamp");--> statement-breakpoint
CREATE UNIQUE INDEX "market_asset_network_addr_uidx" ON "market_asset" USING btree ("network","address_normalized");--> statement-breakpoint
CREATE INDEX "market_asset_origin_idx" ON "market_asset" USING btree ("network","origin");--> statement-breakpoint
CREATE INDEX "market_asset_discovered_idx" ON "market_asset" USING btree ("first_discovered_at");--> statement-breakpoint
CREATE INDEX "market_asset_active_idx" ON "market_asset" USING btree ("is_active","network");--> statement-breakpoint
CREATE UNIQUE INDEX "market_pool_network_addr_uidx" ON "market_pool" USING btree ("network","pool_address_normalized");--> statement-breakpoint
CREATE INDEX "market_pool_base_asset_idx" ON "market_pool" USING btree ("base_asset_id");--> statement-breakpoint
CREATE INDEX "market_pool_dex_idx" ON "market_pool" USING btree ("network","dex_id");--> statement-breakpoint
CREATE UNIQUE INDEX "native_token_launch_asset_uidx" ON "native_token_launch" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "native_token_launch_creator_idx" ON "native_token_launch" USING btree ("creator_wallet","created_at");