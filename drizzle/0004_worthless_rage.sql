CREATE TABLE "tracked_asset" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"ecosystem" text NOT NULL,
	"network" text NOT NULL,
	"canonical_id" text NOT NULL,
	"address" text NOT NULL,
	"address_normalized" text NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"decimals" integer,
	"metadata_json" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tracked_perp_market" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"ecosystem" text NOT NULL,
	"venue" text NOT NULL,
	"canonical_id" text NOT NULL,
	"symbol" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_watchlist" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"instrument_kind" text NOT NULL,
	"ecosystem" text NOT NULL,
	"tracked_asset_id" text,
	"tracked_perp_market_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_watchlist_single_instrument_chk" CHECK (("user_watchlist"."instrument_kind" = 'spot' AND "user_watchlist"."tracked_asset_id" IS NOT NULL AND "user_watchlist"."tracked_perp_market_id" IS NULL) OR ("user_watchlist"."instrument_kind" = 'perp' AND "user_watchlist"."tracked_perp_market_id" IS NOT NULL AND "user_watchlist"."tracked_asset_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "preferred_market_chain" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "tracked_asset" ADD CONSTRAINT "tracked_asset_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_perp_market" ADD CONSTRAINT "tracked_perp_market_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_watchlist" ADD CONSTRAINT "user_watchlist_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_watchlist" ADD CONSTRAINT "user_watchlist_tracked_asset_id_tracked_asset_id_fk" FOREIGN KEY ("tracked_asset_id") REFERENCES "public"."tracked_asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_watchlist" ADD CONSTRAINT "user_watchlist_tracked_perp_market_id_tracked_perp_market_id_fk" FOREIGN KEY ("tracked_perp_market_id") REFERENCES "public"."tracked_perp_market"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tracked_asset_user_canonical_uidx" ON "tracked_asset" USING btree ("user_id","canonical_id");--> statement-breakpoint
CREATE INDEX "tracked_asset_user_network_idx" ON "tracked_asset" USING btree ("user_id","network");--> statement-breakpoint
CREATE UNIQUE INDEX "tracked_perp_market_user_canonical_uidx" ON "tracked_perp_market" USING btree ("user_id","canonical_id");--> statement-breakpoint
CREATE INDEX "tracked_perp_market_user_venue_idx" ON "tracked_perp_market" USING btree ("user_id","venue");--> statement-breakpoint
CREATE UNIQUE INDEX "user_watchlist_user_asset_uidx" ON "user_watchlist" USING btree ("user_id","tracked_asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_watchlist_user_perp_uidx" ON "user_watchlist" USING btree ("user_id","tracked_perp_market_id");--> statement-breakpoint
CREATE INDEX "user_watchlist_user_kind_idx" ON "user_watchlist" USING btree ("user_id","instrument_kind");