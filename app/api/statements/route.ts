import { and, eq, gte, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { ledgerEntries, transactions } from "@/db/schema";
import { route } from "@/lib/api";
import { db } from "@/lib/db";
import { requireCustomer } from "@/lib/demo-user";
import { AppError } from "@/lib/errors";
import { PyUnavailable, callPy } from "@/lib/py";
import { getOwnWallet } from "@/lib/queries";

const query = z.object({
  walletId: z.string().min(1),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "period must be YYYY-MM"),
});

const labels: Record<string, string> = { transfer: "Transfer", topup: "Top-up", refund: "Refund", reversal: "Reversal" };

export const GET = route(async (req, { requestId }) => {
  const user = await requireCustomer(req);
  const { walletId, period } = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  await getOwnWallet(user.id, walletId);

  const [y, m] = period.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));

  const [opening] = await db
    .select({ total: sql<string>`coalesce(sum(${ledgerEntries.amount}), 0)` })
    .from(ledgerEntries)
    .where(and(eq(ledgerEntries.walletId, walletId), lt(ledgerEntries.createdAt, start)));
  const rows = await db
    .select({ id: transactions.id, type: transactions.type, note: transactions.description,
      at: ledgerEntries.createdAt, amount: ledgerEntries.amount })
    .from(ledgerEntries)
    .innerJoin(transactions, eq(transactions.id, ledgerEntries.transactionId))
    .where(and(eq(ledgerEntries.walletId, walletId), gte(ledgerEntries.createdAt, start), lt(ledgerEntries.createdAt, end)));

  try {
    const statement = await callPy<Record<string, unknown>>("/statement", {
      wallet_id: walletId,
      period,
      opening_balance: Number(opening.total),
      entries: rows.map((r) => ({
        id: r.id, date: r.at.toISOString(), amount: r.amount,
        description: [labels[r.type], r.note].filter(Boolean).join(" · "),
      })),
    }, requestId, 5000);
    return { statement };
  } catch (err) {
    if (err instanceof PyUnavailable) {
      throw new AppError("STATEMENT_UNAVAILABLE", "Statements are temporarily unavailable. Balances and transfers still work.", 503);
    }
    throw err;
  }
});
