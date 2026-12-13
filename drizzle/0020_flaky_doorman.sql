CREATE TABLE "treasury_ata_broadcast_attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"ata_address" text NOT NULL,
	"signature" text NOT NULL,
	"blockhash" text NOT NULL,
	"last_valid_block_height" bigint,
	"session_id" text,
	"status" text NOT NULL,
	"reconciliation_outcome" text,
	"reconciled_at" timestamp with time zone,
	"error_code" text,
	"error_message" text,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "treasury_ata_ba_signature_uidx" ON "treasury_ata_broadcast_attempts" USING btree ("signature");--> statement-breakpoint
CREATE UNIQUE INDEX "treasury_ata_ba_active_attempt_uidx" ON "treasury_ata_broadcast_attempts" USING btree ("ata_address") WHERE "treasury_ata_broadcast_attempts"."status" IN ('pending', 'finalized');--> statement-breakpoint
CREATE INDEX "treasury_ata_ba_ata_status_idx" ON "treasury_ata_broadcast_attempts" USING btree ("ata_address","status","created_at");