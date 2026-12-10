ALTER TABLE "wallet_nonce" ADD COLUMN "requested_by_user_id" text;--> statement-breakpoint
ALTER TABLE "wallet_nonce" ADD CONSTRAINT "wallet_nonce_requested_by_user_id_user_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_identity_primary_per_family_uidx" ON "wallet_identity" USING btree ("user_id","chain_family") WHERE "wallet_identity"."is_primary" = true;--> statement-breakpoint
UPDATE "wallet_nonce" AS wn
SET "requested_by_user_id" = (
  SELECT wi."user_id"
  FROM "wallet_identity" AS wi
  WHERE wi."chain_family" = wn."chain_family"
    AND wi."address_normalized" = wn."address_normalized"
)
WHERE wn."purpose" = 'link'
  AND wn."requested_by_user_id" IS NULL;--> statement-breakpoint
ALTER TABLE "wallet_nonce" ADD CONSTRAINT "wallet_nonce_link_user_chk" CHECK (("wallet_nonce"."purpose" <> 'link' OR "wallet_nonce"."requested_by_user_id" IS NOT NULL));