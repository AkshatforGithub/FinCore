import { and, eq, inArray, sql } from "drizzle-orm";
import { auditLog, ledgerEntries, transactions, wallets } from "@/db/schema";
import { db, type Tx } from "@/lib/db";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { newId } from "@/lib/ids";

export type Leg = { walletId: string; amount: number }; // amount in cents: + credit, - debit
export type TxnType = (typeof transactions.$inferSelect)["type"];
export type Transaction = typeof transactions.$inferSelect;

export type PostInput = {
  type: TxnType;
  idempotencyKey: string;
  description?: string;
  initiatedBy: string;
  legs: Leg[];
  reversesId?: string;
};

export type PostResult = { transaction: Transaction; replayed: boolean };

function validateLegs(legs: Leg[]) {
  if (legs.length < 2) throw new AppError("INVALID_LEGS", "A transaction needs at least two legs");
  for (const l of legs) {
    if (!Number.isSafeInteger(l.amount) || l.amount === 0) {
      throw new AppError("INVALID_AMOUNT", "Leg amounts must be non-zero whole cents");
    }
  }
  if (legs.reduce((s, l) => s + l.amount, 0) !== 0) {
    throw new AppError("UNBALANCED", "Legs must sum to zero");
  }
}

async function findByKey(tx: Tx | typeof db, key: string) {
  const [row] = await tx.select().from(transactions).where(eq(transactions.idempotencyKey, key));
  return row;
}

export async function writeAudit(
  tx: Tx,
  a: { actor: string; action: string; entity: string; entityId: string; data?: unknown },
) {
  await tx.insert(auditLog).values({ id: newId("aud"), ...a, data: a.data ?? null });
}

/** Post a balanced transaction inside an existing DB transaction. */
export async function postInTx(tx: Tx, input: PostInput): Promise<PostResult> {
  validateLegs(input.legs);

  const existing = await findByKey(tx, input.idempotencyKey);
  if (existing) return { transaction: existing, replayed: true };

  // Lock every wallet involved, always in id order so two transfers can't deadlock.
  const ids = [...new Set(input.legs.map((l) => l.walletId))].sort();
  const locked = await tx
    .select({ id: wallets.id, kind: wallets.kind })
    .from(wallets)
    .where(inArray(wallets.id, ids))
    .orderBy(wallets.id)
    .for("update");
  if (locked.length !== ids.length) throw new AppError("WALLET_NOT_FOUND", "Unknown wallet", 404);

  // Customer wallets may never go below zero. System wallets (clearing, fees) may.
  const customerIds = locked.filter((w) => w.kind === "customer").map((w) => w.id);
  if (customerIds.length) {
    const balances = await tx
      .select({ walletId: ledgerEntries.walletId, balance: sql<string>`sum(${ledgerEntries.amount})` })
      .from(ledgerEntries)
      .where(inArray(ledgerEntries.walletId, customerIds))
      .groupBy(ledgerEntries.walletId);
    const bal = new Map(balances.map((b) => [b.walletId, Number(b.balance)]));
    for (const id of customerIds) {
      const net = input.legs.filter((l) => l.walletId === id).reduce((s, l) => s + l.amount, 0);
      if ((bal.get(id) ?? 0) + net < 0) {
        throw new AppError("INSUFFICIENT_FUNDS", "Insufficient funds", 422);
      }
    }
  }

  const id = newId("txn");
  const [transaction] = await tx
    .insert(transactions)
    .values({
      id,
      type: input.type,
      status: "posted",
      idempotencyKey: input.idempotencyKey,
      description: input.description ?? "",
      initiatedBy: input.initiatedBy,
      reversesId: input.reversesId,
    })
    .returning();
  await tx.insert(ledgerEntries).values(
    input.legs.map((l) => ({ id: newId("le"), transactionId: id, walletId: l.walletId, amount: l.amount })),
  );
  await writeAudit(tx, {
    actor: input.initiatedBy,
    action: `${input.type}.posted`,
    entity: "transaction",
    entityId: id,
    data: { legs: input.legs },
  });
  return { transaction, replayed: false };
}

/**
 * Post a balanced transaction atomically. Safe to retry with the same idempotency key:
 * a repeat returns the original transaction and writes nothing.
 */
export async function postTransaction(input: PostInput): Promise<PostResult> {
  try {
    return await db.transaction((tx) => postInTx(tx, input));
  } catch (err) {
    // Two requests with the same key raced past the lookup; the loser returns the winner's result.
    if (isUniqueViolation(err, "transactions_idempotency_key_unique")) {
      const existing = await findByKey(db, input.idempotencyKey);
      if (existing) return { transaction: existing, replayed: true };
    }
    throw err;
  }
}

/** Reverse a posted transaction inside an existing DB transaction by posting its mirror image. */
export async function reverseInTx(tx: Tx, transactionId: string, actor: string, description?: string): Promise<PostResult> {
  const [orig] = await tx.select().from(transactions).where(eq(transactions.id, transactionId)).for("update");
  if (!orig) throw new AppError("NOT_FOUND", "Transaction not found", 404);
  if (orig.status === "reversed") throw new AppError("ALREADY_REVERSED", "Transaction was already reversed", 409);
  if (orig.status !== "posted" || orig.type === "reversal") {
    throw new AppError("NOT_REVERSIBLE", "Only posted, non-reversal transactions can be reversed", 409);
  }
  const entries = await tx.select().from(ledgerEntries).where(eq(ledgerEntries.transactionId, orig.id));
  const result = await postInTx(tx, {
    type: "reversal",
    idempotencyKey: `reverse-${orig.id}`,
    description: description ?? `Reversal of ${orig.id}`,
    initiatedBy: actor,
    reversesId: orig.id,
    legs: entries.map((e) => ({ walletId: e.walletId, amount: -e.amount })),
  });
  await tx
    .update(transactions)
    .set({ status: "reversed" })
    .where(and(eq(transactions.id, orig.id), eq(transactions.status, "posted")));
  return result;
}

/** Reverse a posted transaction once. A second attempt fails with ALREADY_REVERSED. */
export async function reverseTransaction(transactionId: string, actor: string, description?: string): Promise<PostResult> {
  try {
    return await db.transaction((tx) => reverseInTx(tx, transactionId, actor, description));
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("ALREADY_REVERSED", "Transaction was already reversed", 409);
    throw err;
  }
}

/** System-wide double-entry check: all entries ever written must sum to zero. */
export async function ledgerTotal(): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${ledgerEntries.amount}), 0)` }).from(ledgerEntries);
  return Number(row.total);
}

export async function walletBalance(walletId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${ledgerEntries.amount}), 0)` })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.walletId, walletId));
  return Number(row.total);
}
