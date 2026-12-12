ALTER TABLE "payment_intents" ADD COLUMN "idempotency_key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN "created_by" text NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_events" ADD COLUMN "outcome" text NOT NULL;--> statement-breakpoint
CREATE INDEX "payment_intents_created_at" ON "payment_intents" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "provider_events_intent" ON "provider_events" USING btree ("intent_id");--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_idempotency_key_unique" UNIQUE("idempotency_key");