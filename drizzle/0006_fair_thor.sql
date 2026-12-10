CREATE TABLE "asset_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"asset_id" text NOT NULL,
	"network" text NOT NULL,
	"verification_status" text NOT NULL,
	"tradability_status" text NOT NULL,
	"risk_status" text NOT NULL,
	"authority_json" text NOT NULL,
	"pool_verification_json" text NOT NULL,
	"quote_verification_json" text NOT NULL,
	"risk_indicators_json" text NOT NULL,
	"provider_sources" text NOT NULL,
	"verified_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pool_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"pool_id" text NOT NULL,
	"network" text NOT NULL,
	"quality_status" text NOT NULL,
	"base_quote_valid" boolean NOT NULL,
	"liquidity_usd" double precision,
	"volume_24h_usd" double precision,
	"evidence_json" text,
	"provider_source" text NOT NULL,
	"verified_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "asset_verification" ADD CONSTRAINT "asset_verification_asset_id_market_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."market_asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_verification" ADD CONSTRAINT "pool_verification_pool_id_market_pool_id_fk" FOREIGN KEY ("pool_id") REFERENCES "public"."market_pool"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_verification_asset_ts_idx" ON "asset_verification" USING btree ("asset_id","verified_at");--> statement-breakpoint
CREATE INDEX "asset_verification_network_idx" ON "asset_verification" USING btree ("network","verification_status");--> statement-breakpoint
CREATE INDEX "pool_verification_pool_ts_idx" ON "pool_verification" USING btree ("pool_id","verified_at");