import { tool } from "ai";
import { z } from "zod";
import { listOwnDisputes } from "@/lib/disputes";
import { formatCents, formatSigned } from "@/lib/money";
import { listOwnTopups } from "@/lib/payments";
import { listTransactions, listWallets } from "@/lib/queries";

// The assistant's tools are read-only and scoped to the acting customer: each one wraps a query
// that already filters by user id. Amounts come back pre-formatted so the model never does money math.

export function assistantTools(userId: string) {
  return {
    getBalances: tool({
      description: "Get the customer's wallets and their current balances.",
      inputSchema: z.object({}),
      execute: async () => {
        const wallets = await listWallets(userId);
        return {
          wallets: wallets.map((w) => ({ id: w.id, name: w.name, balance: formatCents(w.balance) })),
          total: formatCents(wallets.reduce((s, w) => s + w.balance, 0)),
        };
      },
    }),
    recentTransactions: tool({
      description: "List the customer's most recent transactions, newest first. Optionally filter by status.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).default(5),
        status: z.enum(["posted", "pending", "failed", "reversed"]).optional(),
      }),
      execute: async ({ limit, status }) => {
        const { items } = await listTransactions(userId, { limit, status });
        return {
          transactions: items.map((t) => ({
            id: t.id, date: t.createdAt.slice(0, 10), description: t.label, note: t.note || undefined,
            type: t.type, status: t.status, amount: formatSigned(t.net),
          })),
        };
      },
    }),
    myDisputes: tool({
      description: "List the customer's disputes and their outcomes.",
      inputSchema: z.object({}),
      execute: async () => ({
        disputes: (await listOwnDisputes(userId)).slice(0, 20).map((d) => ({
          id: d.id, transactionId: d.transactionId, amount: formatCents(d.amount), status: d.status,
          reason: d.reason, outcome: d.resolutionNote ?? undefined, moneyReturned: Boolean(d.reversalId),
        })),
      }),
    }),
    myTopups: tool({
      description: "List the customer's card top-ups (payment intents) and their status.",
      inputSchema: z.object({}),
      execute: async () => ({
        topups: (await listOwnTopups(userId)).slice(0, 20).map((t) => ({
          id: t.id, walletId: t.walletId, amount: formatCents(t.amount), status: t.status,
          failureReason: t.failureReason ?? undefined, date: t.createdAt.toISOString().slice(0, 10),
        })),
      }),
    }),
  };
}

export type ToolName = keyof ReturnType<typeof assistantTools>;
