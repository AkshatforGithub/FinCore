import { and, asc, eq, sql } from "drizzle-orm";
import { beneficiaries, users, wallets } from "@/db/schema";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

// Read helpers shared by API routes (and later the assistant's tools).
// Every function takes the acting user's id and only returns that user's data.

export async function listWallets(userId: string) {
  const rows = await db.execute<{ id: string; name: string; currency: string; balance: string }>(sql`
    select w.id, w.name, w.currency, coalesce(sum(e.amount), 0)::bigint as balance
    from wallets w left join ledger_entries e on e.wallet_id = w.id
    where w.user_id = ${userId}
    group by w.id order by w.created_at, w.id`);
  return rows.rows.map((r) => ({ ...r, balance: Number(r.balance) }));
}

export async function getOwnWallet(userId: string, walletId: string) {
  const [w] = await db.select().from(wallets).where(and(eq(wallets.id, walletId), eq(wallets.userId, userId)));
  if (!w) throw new AppError("WALLET_NOT_FOUND", "Wallet not found", 404);
  return w;
}

export async function listBeneficiaries(ownerId: string) {
  return db
    .select({
      id: beneficiaries.id,
      nickname: beneficiaries.nickname,
      walletId: beneficiaries.walletId,
      walletName: wallets.name,
      ownerName: users.name,
    })
    .from(beneficiaries)
    .innerJoin(wallets, eq(wallets.id, beneficiaries.walletId))
    .innerJoin(users, eq(users.id, wallets.userId))
    .where(eq(beneficiaries.ownerId, ownerId))
    .orderBy(asc(beneficiaries.nickname));
}

export type TxnRow = {
  id: string;
  type: "transfer" | "topup" | "refund" | "reversal";
  status: "pending" | "posted" | "failed" | "reversed";
  note: string;
  label: string;
  net: number; // effect on this user's wallets, in cents
  reversesId: string | null;
  reversedById: string | null;
  createdAt: string;
};

type RawTxn = {
  id: string; type: TxnRow["type"]; status: TxnRow["status"]; description: string;
  reverses_id: string | null; reversed_by: string | null; created_at: string | Date; net: string; cursor_ts: string;
};

// Cursors carry the row's created_at with full microsecond precision (as Postgres stores it).
// A JS Date only keeps milliseconds, which would skip rows that share a millisecond.
export const cursorTs = (col: ReturnType<typeof sql>) =>
  sql`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export function encodeCursor(createdAt: string, id: string) {
  return Buffer.from(`${createdAt}|${id}`).toString("base64url");
}
export function decodeCursor(cursor: string): { createdAt: string; id: string } {
  const [createdAt, id] = Buffer.from(cursor, "base64url").toString().split("|");
  if (!createdAt || !id || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(createdAt)) throw new AppError("INVALID_CURSOR", "Bad cursor");
  return { createdAt, id };
}

async function counterparties(userId: string, txnIds: string[]) {
  if (!txnIds.length) return new Map<string, string>();
  const rows = await db.execute<{ transaction_id: string; name: string }>(sql`
    select distinct e.transaction_id, u.name
    from ledger_entries e join wallets w on w.id = e.wallet_id join users u on u.id = w.user_id
    where e.transaction_id in ${txnIds}
      and w.user_id <> ${userId}`);
  return new Map(rows.rows.map((r) => [r.transaction_id, r.name]));
}

function toRow(r: RawTxn, cp: Map<string, string>): TxnRow {
  const net = Number(r.net);
  const who = cp.get(r.id);
  const label =
    r.type === "transfer" ? (net < 0 ? `To ${who ?? "unknown"}` : `From ${who ?? "unknown"}`)
    : r.type === "topup" ? "Top-up"
    : r.type === "reversal" ? "Reversal"
    : "Refund";
  return {
    id: r.id, type: r.type, status: r.status, note: r.description, label, net,
    reversesId: r.reverses_id, reversedById: r.reversed_by,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

const TXN_SELECT = sql`
  select t.id, t.type, t.status, t.description, t.reverses_id, t.created_at, ${cursorTs(sql`t.created_at`)} as cursor_ts,
         (select r.id from transactions r where r.reverses_id = t.id) as reversed_by,
         sum(e.amount)::bigint as net
  from transactions t
  join ledger_entries e on e.transaction_id = t.id
  join wallets w on w.id = e.wallet_id and w.user_id = `;

export async function listTransactions(
  userId: string,
  opts: { status?: TxnRow["status"]; cursor?: string; limit?: number } = {},
) {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const c = opts.cursor ? decodeCursor(opts.cursor) : undefined;
  const rows = await db.execute<RawTxn>(sql`
    ${TXN_SELECT}${userId}
    where true
      ${opts.status ? sql`and t.status = ${opts.status}` : sql``}
      ${c ? sql`and (t.created_at, t.id) < (${c.createdAt}::timestamptz, ${c.id})` : sql``}
    group by t.id
    order by t.created_at desc, t.id desc
    limit ${limit + 1}`);
  const page = rows.rows.slice(0, limit);
  const lastRaw = page.at(-1);
  const cp = await counterparties(userId, page.map((r) => r.id));
  const items = page.map((r) => toRow(r, cp));
  return { items, nextCursor: rows.rows.length > limit && lastRaw ? encodeCursor(lastRaw.cursor_ts, lastRaw.id) : null };
}

export async function getTransaction(userId: string, id: string) {
  const rows = await db.execute<RawTxn>(sql`${TXN_SELECT}${userId} where t.id = ${id} group by t.id`);
  const r = rows.rows[0];
  if (!r) throw new AppError("NOT_FOUND", "Transaction not found", 404);
  return toRow(r, await counterparties(userId, [r.id]));
}
