import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { paymentIntents, providerEvents } from "@/db/schema";
import { db } from "@/lib/db";
import type { DemoUser } from "@/lib/demo-user";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { ledgerTotal, walletBalance } from "@/lib/ledger";
import { CLEARING_WALLET, handleWebhook, signPayload, type EventType, type ProviderEvent } from "@/lib/provider";
import { getOwnWallet } from "@/lib/queries";

export const MAX_TOPUP_CENTS = 500_000; // $5,000 per top-up in the demo

export const topupSchema = z.object({
  walletId: z.string().min(1),
  amount: z.number().int("amount must be whole cents").positive().max(MAX_TOPUP_CENTS),
});

/** Create a payment intent. Nothing touches the ledger until the provider confirms it. */
export async function createTopup(user: DemoUser, input: z.infer<typeof topupSchema>, idempotencyKey: string) {
  await getOwnWallet(user.id, input.walletId);
  const key = `${user.id}:${idempotencyKey}`;
  const existing = async () => {
    const [row] = await db.select().from(paymentIntents).where(eq(paymentIntents.idempotencyKey, key));
    return row;
  };
  const found = await existing();
  if (found) return { intent: found, replayed: true };
  try {
    const [intent] = await db.insert(paymentIntents).values({
      id: newId("pi"), walletId: input.walletId, amount: input.amount, idempotencyKey: key, createdBy: user.id,
    }).returning();
    return { intent, replayed: false };
  } catch (err) {
    if (isUniqueViolation(err)) {
      const row = await existing();
      if (row) return { intent: row, replayed: true };
    }
    throw err;
  }
}

const intentColumns = {
  id: paymentIntents.id, walletId: paymentIntents.walletId, amount: paymentIntents.amount,
  status: paymentIntents.status, transactionId: paymentIntents.transactionId,
  settledAmount: paymentIntents.settledAmount, failureReason: paymentIntents.failureReason,
  createdAt: paymentIntents.createdAt, updatedAt: paymentIntents.updatedAt,
};

export async function listOwnTopups(userId: string) {
  return db.select(intentColumns).from(paymentIntents)
    .where(eq(paymentIntents.createdBy, userId))
    .orderBy(desc(paymentIntents.createdAt)).limit(50);
}

// ---------------------------------------------------------------------------
// Simulated provider. It builds a signed event and delivers it to the same handler the
// webhook route uses, so signature checks, dedupe and the state machine all run for real.

export const simulateSchema = z.object({
  intentId: z.string().min(1),
  action: z.enum(["succeed", "fail", "settle", "settle_short", "settlement_failed", "replay"]),
  deliveries: z.number().int().min(1).max(3).default(1), // >1 sends the same event concurrently
  signature: z.enum(["valid", "invalid", "stale"]).default("valid"),
});
export type SimulateInput = z.infer<typeof simulateSchema>;

const actionEvent: Record<Exclude<SimulateInput["action"], "replay">, EventType> = {
  succeed: "payment.succeeded",
  fail: "payment.failed",
  settle: "payment.settled",
  settle_short: "payment.settled",
  settlement_failed: "settlement.failed",
};

export type Delivery =
  | { ok: true; duplicate: boolean; outcome: string; intentStatus?: string }
  | { ok: false; code: string; message: string };

export async function simulate(user: DemoUser, input: SimulateInput) {
  const [intent] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, input.intentId));
  if (!intent) throw new AppError("INTENT_NOT_FOUND", "Payment intent not found", 404);
  if (user.role === "customer") await getOwnWallet(user.id, intent.walletId).catch(() => {
    throw new AppError("INTENT_NOT_FOUND", "Payment intent not found", 404);
  });

  let event: ProviderEvent;
  if (input.action === "replay") {
    const [last] = await db.select({ payload: providerEvents.payload }).from(providerEvents)
      .where(eq(providerEvents.intentId, intent.id))
      .orderBy(desc(providerEvents.receivedAt), desc(providerEvents.id)).limit(1);
    if (!last) throw new AppError("NOTHING_TO_REPLAY", "The provider hasn't sent an event for this intent yet", 409);
    event = last.payload as ProviderEvent;
  } else {
    const short = Math.max(1, intent.amount - Math.max(1, Math.round(intent.amount / 100)));
    event = {
      id: newId("evt"),
      type: actionEvent[input.action],
      created: Math.floor(Date.now() / 1000),
      data: {
        intentId: intent.id,
        ...(input.action === "succeed" || input.action === "settle" ? { amount: intent.amount } : {}),
        ...(input.action === "settle_short" ? { amount: short } : {}),
        ...(input.action === "fail" ? { reason: "Card declined (simulated)" } : {}),
        ...(input.action === "settlement_failed" ? { reason: "Funds returned by the card network (simulated)" } : {}),
      },
    };
  }

  const body = JSON.stringify(event);
  const now = Math.floor(Date.now() / 1000);
  const header =
    input.signature === "stale" ? signPayload(body, now - 3600)
    : input.signature === "invalid" ? signPayload(body + "tampered", now)
    : signPayload(body, now);

  const deliveries: Delivery[] = await Promise.all(
    Array.from({ length: input.deliveries }, async () => {
      try {
        return { ok: true as const, ...(await handleWebhook(body, header)) };
      } catch (err) {
        if (err instanceof AppError) return { ok: false as const, code: err.code, message: err.message };
        throw err;
      }
    }),
  );
  return { event, deliveries };
}

// ---------------------------------------------------------------------------
// Reconciliation: compare what the provider told us (stored events) with what the
// ledger actually holds for each payment intent.

export type ReconStatus = "matched" | "pending" | "break";
export type ReconRow = {
  intentId: string; walletId: string; ownerName: string; amount: number; intentStatus: string;
  providerState: string; providerAmount: number | null; expectedLedger: number; ledgerNet: number;
  status: ReconStatus; note: string; failureReason: string | null; transactionId: string | null;
  eventCount: number; createdAt: string;
};

type RawRecon = {
  id: string; wallet_id: string; owner_name: string; amount: string; status: string; failure_reason: string | null;
  transaction_id: string | null; created_at: string | Date; ledger_net: string; event_count: string;
  last_event: ProviderEvent | null;
};

export async function reconcile(opts: { limit?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 200);
  const rows = await db.execute<RawRecon>(sql`
    select i.id, i.wallet_id, u.name as owner_name, i.amount, i.status, i.failure_reason, i.transaction_id, i.created_at,
      coalesce((
        select sum(e.amount) from ledger_entries e join transactions t on t.id = e.transaction_id
        where e.wallet_id = i.wallet_id and i.transaction_id is not null
          and (t.id = i.transaction_id or t.reverses_id = i.transaction_id)
      ), 0)::bigint as ledger_net,
      (select count(*) from provider_events pe where pe.intent_id = i.id) as event_count,
      (select pe.payload from provider_events pe where pe.intent_id = i.id
        order by pe.received_at desc, pe.id desc limit 1) as last_event
    from payment_intents i
    join wallets w on w.id = i.wallet_id
    join users u on u.id = w.user_id
    order by i.created_at desc, i.id desc
    limit ${limit}`);

  const items: ReconRow[] = rows.rows.map((r) => {
    const amount = Number(r.amount);
    const ledgerNet = Number(r.ledger_net);
    const ev = r.last_event;
    let providerState = "no events yet";
    let providerAmount: number | null = null;
    let expected = 0;
    let settledView = false;
    switch (ev?.type) {
      case "payment.succeeded":
        providerState = "succeeded, not settled";
        providerAmount = ev.data.amount ?? amount;
        expected = providerAmount;
        break;
      case "payment.settled":
        providerState = "settled";
        providerAmount = ev.data.amount ?? amount;
        expected = providerAmount;
        settledView = true;
        break;
      case "payment.failed":
        providerState = "payment failed";
        break;
      case "settlement.failed":
        providerState = "settlement failed";
        settledView = true;
        break;
    }
    let status: ReconStatus;
    let note: string;
    if (ledgerNet !== expected) {
      status = "break";
      note = `Ledger holds ${ledgerNet} cents, provider implies ${expected}`;
    } else if (!ev || ev.type === "payment.succeeded") {
      status = "pending";
      note = ev ? "Awaiting settlement" : "Awaiting provider";
    } else {
      status = "matched";
      note = settledView ? "Provider and ledger agree" : "Failed payment, nothing posted";
    }
    return {
      intentId: r.id, walletId: r.wallet_id, ownerName: r.owner_name, amount, intentStatus: r.status,
      providerState, providerAmount, expectedLedger: expected, ledgerNet, status, note,
      failureReason: r.failure_reason, transactionId: r.transaction_id, eventCount: Number(r.event_count),
      createdAt: new Date(r.created_at).toISOString(),
    };
  });

  const [total, clearing] = await Promise.all([ledgerTotal(), walletBalance(CLEARING_WALLET)]);
  const count = (s: ReconStatus) => items.filter((i) => i.status === s).length;
  return {
    summary: {
      intents: items.length, matched: count("matched"), pending: count("pending"), breaks: count("break"),
      ledgerTotal: total, ledgerBalanced: total === 0, clearingBalance: clearing,
    },
    items,
  };
}

export async function listProviderEvents(limit = 50) {
  return db.select({
    id: providerEvents.id, providerEventId: providerEvents.providerEventId, type: providerEvents.type,
    intentId: providerEvents.intentId, outcome: providerEvents.outcome, receivedAt: providerEvents.receivedAt,
  }).from(providerEvents).orderBy(desc(providerEvents.receivedAt), desc(providerEvents.id)).limit(limit);
}

