import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { beneficiaries, ledgerEntries, riskAlerts, transactions } from "@/db/schema";
import { log } from "@/lib/api";
import { db } from "@/lib/db";
import { runAfterResponse } from "@/lib/defer";
import type { DemoUser } from "@/lib/demo-user";
import { AppError } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { postTransaction, type Leg } from "@/lib/ledger";
import { PyUnavailable, callPy, quoteFee } from "@/lib/py";
import { getOwnWallet } from "@/lib/queries";

export const MAX_TRANSFER_CENTS = 1_000_000; // $10,000 per transfer in the demo
export const FEES_WALLET = "sys_fees";

export const transferSchema = z.object({
  fromWalletId: z.string().min(1),
  beneficiaryId: z.string().min(1),
  amount: z.number().int("amount must be whole cents").positive().max(MAX_TRANSFER_CENTS),
  note: z.string().trim().max(140).optional().default(""),
});
export type TransferInput = z.infer<typeof transferSchema>;

export function requireIdempotencyKey(req: Request): string {
  const key = req.headers.get("idempotency-key")?.trim();
  if (!key || key.length > 100) {
    throw new AppError("IDEMPOTENCY_KEY_REQUIRED", "Send a unique Idempotency-Key header (max 100 chars)");
  }
  return key;
}

export async function createTransfer(user: DemoUser, input: TransferInput, idempotencyKey: string, requestId?: string) {
  // Ownership checks and the fee quote are independent, so run them together.
  // The fee comes from the Python service. If it's down, the transfer still goes through
  // and the fee is waived (logged), so a calculation outage never blocks payments.
  const [from, [ben], quoted] = await Promise.all([
    getOwnWallet(user.id, input.fromWalletId),
    db.select().from(beneficiaries)
      .where(and(eq(beneficiaries.id, input.beneficiaryId), eq(beneficiaries.ownerId, user.id))),
    quoteFee(input.amount, requestId),
  ]);
  if (!ben) throw new AppError("BENEFICIARY_NOT_FOUND", "Beneficiary not found", 404);
  if (ben.walletId === from.id) throw new AppError("SAME_WALLET", "Cannot transfer to the same wallet");
  const fee = quoted ?? 0;
  if (quoted === null) log("warn", "fee waived: calculation service unavailable", { requestId, userId: user.id });

  const legs: Leg[] = [
    { walletId: from.id, amount: -(input.amount + fee) },
    { walletId: ben.walletId, amount: input.amount },
  ];
  if (fee > 0) legs.push({ walletId: FEES_WALLET, amount: fee });

  // Keys are scoped per user so one customer's key can never replay another's transfer.
  const result = await postTransaction({
    type: "transfer",
    idempotencyKey: `${user.id}:${idempotencyKey}`,
    description: input.note,
    initiatedBy: user.id,
    legs,
  });

  if (!result.replayed) {
    // Risk scoring is decision support for ops: it never delays or blocks the customer's transfer.
    await runAfterResponse(() =>
      scoreRisk(user.id, from.id, input.amount, result.transaction.id, ben.createdAt, requestId));
  }
  return { ...result, fee: result.replayed ? null : fee, feeWaived: !result.replayed && quoted === null };
}

/** Best effort: ask the Python service to score the transfer and raise an alert if flagged. */
async function scoreRisk(
  userId: string, walletId: string, amount: number, transactionId: string, beneficiaryAddedAt: Date, requestId?: string,
) {
  try {
    const since = new Date(Date.now() - 60 * 60 * 1000);
    const recent = await db
      .select({ amount: ledgerEntries.amount, at: transactions.createdAt })
      .from(transactions)
      .innerJoin(ledgerEntries, and(eq(ledgerEntries.transactionId, transactions.id), eq(ledgerEntries.walletId, walletId)))
      .where(and(eq(transactions.type, "transfer"), eq(transactions.initiatedBy, userId),
        ne(transactions.id, transactionId), gte(transactions.createdAt, since)))
      .orderBy(desc(transactions.createdAt))
      .limit(100);
    const [avg] = await db
      .select({ avg: sql<string | null>`avg(-${ledgerEntries.amount})` })
      .from(ledgerEntries)
      .innerJoin(transactions, eq(transactions.id, ledgerEntries.transactionId))
      .where(and(eq(ledgerEntries.walletId, walletId), eq(transactions.type, "transfer"),
        sql`${ledgerEntries.amount} < 0`, ne(transactions.id, transactionId)));
    const result = await callPy<{ score: number; reasons: string[]; flagged: boolean }>("/risk/score", {
      amount,
      at: new Date().toISOString(),
      recent: recent.map((r) => ({ amount: Math.abs(r.amount), at: r.at.toISOString() })),
      average_amount: avg?.avg ? Math.round(Number(avg.avg)) : null,
      beneficiary_added_at: beneficiaryAddedAt.toISOString(),
    }, requestId);
    if (result.flagged) {
      await db.insert(riskAlerts).values({
        id: newId("risk"), walletId, transactionId, score: result.score, reasons: result.reasons,
      });
      log("info", "risk alert raised", { requestId, transactionId, score: result.score });
    }
  } catch (err) {
    if (err instanceof PyUnavailable) {
      log("warn", "risk scoring skipped: calculation service unavailable", { requestId, transactionId });
      return;
    }
    log("error", "risk scoring failed", { requestId, transactionId, error: String(err) });
  }
}
