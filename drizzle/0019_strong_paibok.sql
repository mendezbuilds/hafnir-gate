CREATE TABLE "treasury_ata_callback_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "treasury_ata_cb_session_exp_idx" ON "treasury_ata_callback_states" USING btree ("session_id","expires_at");