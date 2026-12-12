import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { beneficiaries } from "@/db/schema";
import { db } from "@/lib/db";
import type { DemoUser } from "@/lib/demo-user";
import { AppError } from "@/lib/errors";
import { postTransaction } from "@/lib/ledger";
import { getOwnWallet } from "@/lib/queries";

export const MAX_TRANSFER_CENTS = 1_000_000; // $10,000 per transfer in the demo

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

export async function createTransfer(user: DemoUser, input: TransferInput, idempotencyKey: string) {
  const from = await getOwnWallet(user.id, input.fromWalletId); // ownership check
  const [ben] = await db
    .select()
    .from(beneficiaries)
    .where(and(eq(beneficiaries.id, input.beneficiaryId), eq(beneficiaries.ownerId, user.id)));
  if (!ben) throw new AppError("BENEFICIARY_NOT_FOUND", "Beneficiary not found", 404);
  if (ben.walletId === from.id) throw new AppError("SAME_WALLET", "Cannot transfer to the same wallet");

  // Keys are scoped per user so one customer's key can never replay another's transfer.
  return postTransaction({
    type: "transfer",
    idempotencyKey: `${user.id}:${idempotencyKey}`,
    description: input.note,
    initiatedBy: user.id,
    legs: [
      { walletId: from.id, amount: -input.amount },
      { walletId: ben.walletId, amount: input.amount },
    ],
  });
}
