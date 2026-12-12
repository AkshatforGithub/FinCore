import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { disputes } from "@/db/schema";
import { db } from "@/lib/db";
import type { DemoUser } from "@/lib/demo-user";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { reverseInTx, writeAudit } from "@/lib/ledger";
import { getTransaction } from "@/lib/queries";

export const openDisputeSchema = z.object({
  transactionId: z.string().min(1),
  reason: z.string().trim().min(5, "Tell us a little more (at least 5 characters)").max(500),
});

export const decideSchema = z.object({
  decision: z.enum(["resolve", "reject"]),
  note: z.string().trim().min(3, "Add a short note").max(500),
  reverse: z.boolean().default(false),
});

/** A customer disputes one of their own posted transactions. One open dispute per transaction. */
export async function openDispute(user: DemoUser, input: z.infer<typeof openDisputeSchema>) {
  const txn = await getTransaction(user.id, input.transactionId); // 404 unless it touches this user's wallets
  if (txn.type === "reversal" || txn.status !== "posted") {
    throw new AppError("NOT_DISPUTABLE", "Only posted transactions can be disputed", 409);
  }
  try {
    return await db.transaction(async (tx) => {
      const [dispute] = await tx.insert(disputes).values({
        id: newId("dsp"), transactionId: txn.id, openedBy: user.id, reason: input.reason,
      }).returning();
      await writeAudit(tx, {
        actor: user.id, action: "dispute.opened", entity: "dispute", entityId: dispute.id,
        data: { transactionId: txn.id, reason: input.reason },
      });
      return dispute;
    });
  } catch (err) {
    if (isUniqueViolation(err, "disputes_one_open")) {
      throw new AppError("DISPUTE_ALREADY_OPEN", "This transaction already has an open dispute", 409);
    }
    throw err;
  }
}

export type DisputeRow = {
  id: string; transactionId: string; reason: string; status: "open" | "resolved" | "rejected";
  resolutionNote: string | null; reversalId: string | null; createdAt: string; resolvedAt: string | null;
  openedBy: string; openedByName: string; resolvedByName: string | null;
  txnType: string; txnStatus: string; txnNote: string; amount: number;
};

type RawDispute = {
  id: string; transaction_id: string; reason: string; status: DisputeRow["status"]; resolution_note: string | null;
  reversal_id: string | null; created_at: string | Date; resolved_at: string | Date | null; opened_by: string;
  opened_by_name: string; resolved_by_name: string | null; txn_type: string; txn_status: string; txn_note: string;
  amount: string;
};

async function queryDisputes(where: ReturnType<typeof sql>) {
  const rows = await db.execute<RawDispute>(sql`
    select d.id, d.transaction_id, d.reason, d.status, d.resolution_note, d.reversal_id, d.created_at, d.resolved_at,
      d.opened_by, o.name as opened_by_name, r.name as resolved_by_name,
      t.type as txn_type, t.status as txn_status, t.description as txn_note,
      (select coalesce(sum(e.amount), 0) from ledger_entries e
        join wallets w on w.id = e.wallet_id
        where e.transaction_id = t.id and e.amount > 0 and w.kind = 'customer')::bigint as amount
    from disputes d
    join users o on o.id = d.opened_by
    left join users r on r.id = d.resolved_by
    join transactions t on t.id = d.transaction_id
    where ${where}
    order by d.created_at desc, d.id desc
    limit 100`);
  return rows.rows.map((r): DisputeRow => ({
    id: r.id, transactionId: r.transaction_id, reason: r.reason, status: r.status, resolutionNote: r.resolution_note,
    reversalId: r.reversal_id, createdAt: new Date(r.created_at).toISOString(),
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
    openedBy: r.opened_by, openedByName: r.opened_by_name, resolvedByName: r.resolved_by_name,
    txnType: r.txn_type, txnStatus: r.txn_status, txnNote: r.txn_note, amount: Number(r.amount),
  }));
}

export const listOwnDisputes = (userId: string) => queryDisputes(sql`d.opened_by = ${userId}`);

export const listAllDisputes = (status?: DisputeRow["status"]) =>
  queryDisputes(status ? sql`d.status = ${status}` : sql`true`);

/**
 * Ops resolves (optionally reversing the money) or rejects an open dispute.
 * The reversal, the dispute update and the audit row commit together or not at all.
 */
export async function decideDispute(ops: DemoUser, disputeId: string, input: z.infer<typeof decideSchema>) {
  if (input.reverse && input.decision !== "resolve") {
    throw new AppError("INVALID_DECISION", "Only a resolved dispute can reverse the transaction");
  }
  try {
    return await db.transaction(async (tx) => {
      const [d] = await tx.select().from(disputes).where(eq(disputes.id, disputeId)).for("update");
      if (!d) throw new AppError("NOT_FOUND", "Dispute not found", 404);
      if (d.status !== "open") throw new AppError("DISPUTE_CLOSED", `Dispute is already ${d.status}`, 409);

      let reversalId: string | null = null;
      if (input.reverse) {
        const { transaction } = await reverseInTx(tx, d.transactionId, ops.id, `Dispute ${d.id}: ${input.note}`);
        reversalId = transaction.id;
      }
      const status = input.decision === "resolve" ? "resolved" : "rejected";
      const [updated] = await tx.update(disputes)
        .set({ status, resolutionNote: input.note, resolvedBy: ops.id, resolvedAt: sql`now()`, reversalId })
        .where(and(eq(disputes.id, d.id), eq(disputes.status, "open")))
        .returning();
      await writeAudit(tx, {
        actor: ops.id, action: `dispute.${status}`, entity: "dispute", entityId: d.id,
        data: { transactionId: d.transactionId, note: input.note, reversalId },
      });
      return updated;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("ALREADY_REVERSED", "Transaction was already reversed", 409);
    throw err;
  }
}

