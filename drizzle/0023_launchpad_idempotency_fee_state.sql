ALTER TABLE "native_token_launch" ADD COLUMN IF NOT EXISTS "idempotency_key" text;
ALTER TABLE "native_token_launch" ADD COLUMN IF NOT EXISTS "fee_status" text DEFAULT 'unpaid' NOT NULL;
ALTER TABLE "native_token_launch" ADD COLUMN IF NOT EXISTS "prepared_payload_json" text;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'native_token_launch_idempotency_key_unique'
  ) THEN
    ALTER TABLE "native_token_launch" ADD CONSTRAINT "native_token_launch_idempotency_key_unique" UNIQUE("idempotency_key");
  END IF;
END $$;

UPDATE "native_token_launch"
SET "fee_status" = CASE
  WHEN "creation_fee_tx_hash" IS NOT NULL THEN 'paid'
  WHEN "launch_status" = 'failed' THEN 'failed'
  WHEN "launch_status" = 'awaiting_signature' THEN 'awaiting_signature'
  ELSE 'unpaid'
END;
