import { createHmac, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { paymentIntents, providerEvents } from "@/db/schema";
import { log } from "@/lib/api";
import { db, type Tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { postInTx, reverseInTx, writeAudit } from "@/lib/ledger";

// The simulated payment provider and the webhook receiver share PROVIDER_WEBHOOK_SECRET.
// Signature header: "t=<unix seconds>,v1=<hex HMAC-SHA256 of `${t}.${rawBody}`>".
export const SIGNATURE_HEADER = "provider-signature";
export const TOLERANCE_SECONDS = 300;
export const CLEARING_WALLET = "sys_clearing";

export const eventSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.enum(["payment.succeeded", "payment.failed", "payment.settled", "settlement.failed"]),
  created: z.number().int(),
  data: z.object({
    intentId: z.string().min(1),
    amount: z.number().int().positive().optional(),
    reason: z.string().max(200).optional(),
  }),
});
export type ProviderEvent = z.infer<typeof eventSchema>;
export type EventType = ProviderEvent["type"];

function secret(): string {
  const s = process.env.PROVIDER_WEBHOOK_SECRET;
  if (!s) throw new AppError("WEBHOOK_NOT_CONFIGURED", "PROVIDER_WEBHOOK_SECRET is not set", 500);
  return s;
}

function hmac(t: number, body: string) {
  return createHmac("sha256", secret()).update(`${t}.${body}`).digest("hex");
}

export function signPayload(body: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${hmac(t, body)}`;
}

/** Throws unless the header carries a valid signature for this exact body, made recently. */
export function verifySignature(body: string, header: string | null, now = Math.floor(Date.now() / 1000)) {
  const parts = Object.fromEntries((header ?? "").split(",").map((p) => p.trim().split("=", 2)));
  const t = Number(parts.t);
  const sig = parts.v1;
  if (!header || !Number.isInteger(t) || !sig || !/^[0-9a-f]{64}$/.test(sig)) {
    throw new AppError("INVALID_SIGNATURE", "Missing or malformed signature", 401);
  }
  if (Math.abs(now - t) > TOLERANCE_SECONDS) {
    throw new AppError("STALE_SIGNATURE", "Signature timestamp is outside the allowed window", 401);
  }
  const expected = Buffer.from(hmac(t, body), "hex");
  if (!timingSafeEqual(expected, Buffer.from(sig, "hex"))) {
    throw new AppError("INVALID_SIGNATURE", "Signature does not match", 401);
  }
}

export type WebhookResult = { eventId: string; duplicate: boolean; outcome: string; intentStatus?: string };

/**
 * Apply one verified provider event. Everything happens in one DB transaction:
 * the event row (unique provider_event_id, the dedupe point), the intent change, any ledger
 * posting and the audit row. A redelivered event finds its row and changes nothing.
 */
export async function applyEvent(event: ProviderEvent): Promise<WebhookResult> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(providerEvents)
      .values({
        id: newId("pev"),
        providerEventId: event.id,
        type: event.type,
        intentId: event.data.intentId,
        payload: event,
        outcome: "processing",
      })
      .onConflictDoNothing({ target: providerEvents.providerEventId })
      .returning({ id: providerEvents.id });

    if (!inserted.length) {
      await writeAudit(tx, {
        actor: "provider", action: "webhook.duplicate_ignored", entity: "provider_event", entityId: event.id,
      });
      return { eventId: event.id, duplicate: true, outcome: "duplicate ignored" };
    }

    const [intent] = await tx
      .select().from(paymentIntents).where(eq(paymentIntents.id, event.data.intentId)).for("update");
    if (!intent) throw new AppError("INTENT_NOT_FOUND", "Unknown payment intent", 404);

    const outcome = await transition(tx, intent, event);
    await tx.update(providerEvents).set({ outcome }).where(eq(providerEvents.id, inserted[0].id));
    const [after] = await tx.select({ status: paymentIntents.status }).from(paymentIntents)
      .where(eq(paymentIntents.id, intent.id));
    await writeAudit(tx, {
      actor: "provider", action: `webhook.${event.type}`, entity: "payment_intent", entityId: intent.id,
      data: { eventId: event.id, outcome, from: intent.status, to: after.status },
    });
    return { eventId: event.id, duplicate: false, outcome, intentStatus: after.status };
  });
}

type Intent = typeof paymentIntents.$inferSelect;

async function setIntent(tx: Tx, id: string, values: Partial<Intent>) {
  await tx.update(paymentIntents).set({ ...values, updatedAt: sql`now()` }).where(eq(paymentIntents.id, id));
}

// Intent state machine: created -> succeeded -> settled, created -> failed,
// succeeded -> failed (settlement failed: the credited top-up is reversed).
// Events that don't fit the current state are stored but change nothing.
async function transition(tx: Tx, intent: Intent, event: ProviderEvent): Promise<string> {
  const ignore = (why: string) => `ignored: ${why}`;
  switch (event.type) {
    case "payment.succeeded": {
      if (intent.status !== "created") return ignore(`intent is already ${intent.status}`);
      const { transaction } = await postInTx(tx, {
        type: "topup",
        idempotencyKey: `topup-${intent.id}`,
        description: "Card top-up",
        initiatedBy: intent.createdBy,
        legs: [
          { walletId: CLEARING_WALLET, amount: -intent.amount },
          { walletId: intent.walletId, amount: intent.amount },
        ],
      });
      await setIntent(tx, intent.id, { status: "succeeded", transactionId: transaction.id });
      return `applied: credited wallet (${transaction.id})`;
    }
    case "payment.failed": {
      if (intent.status !== "created") return ignore(`intent is already ${intent.status}`);
      await setIntent(tx, intent.id, { status: "failed", failureReason: event.data.reason ?? "Payment declined" });
      return "applied: payment failed, nothing posted";
    }
    case "payment.settled": {
      if (intent.status !== "succeeded") return ignore(`intent is ${intent.status}, not succeeded`);
      await setIntent(tx, intent.id, { status: "settled", settledAmount: event.data.amount ?? intent.amount });
      return "applied: settled";
    }
    case "settlement.failed": {
      if (intent.status !== "succeeded" || !intent.transactionId) return ignore(`intent is ${intent.status}, not succeeded`);
      const reason = event.data.reason ?? "Settlement failed";
      try {
        // Savepoint: if the reversal is refused, the event and intent updates still commit.
        const { transaction } = await tx.transaction((sp) =>
          reverseInTx(sp, intent.transactionId!, "provider", `Top-up reversed: ${reason}`));
        await setIntent(tx, intent.id, { status: "failed", failureReason: reason });
        return `applied: top-up reversed (${transaction.id})`;
      } catch (err) {
        if (err instanceof AppError && err.code === "INSUFFICIENT_FUNDS") {
          // The customer already spent the money. Keep the wallet non-negative and leave it
          // to ops: reconciliation shows this intent as a break.
          await setIntent(tx, intent.id, { failureReason: `${reason}; reversal blocked: insufficient funds` });
          log("warn", "settlement failed but reversal blocked", { intentId: intent.id });
          return "applied: reversal blocked (insufficient funds), needs ops review";
        }
        throw err;
      }
    }
  }
}

/** Webhook entry point: verify the signature over the raw body, then parse and apply. */
export async function handleWebhook(rawBody: string, signature: string | null): Promise<WebhookResult> {
  verifySignature(rawBody, signature);
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw new AppError("INVALID_JSON", "Webhook body must be valid JSON");
  }
  return applyEvent(eventSchema.parse(json));
}
