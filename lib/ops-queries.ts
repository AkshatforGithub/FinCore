import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { cursorTs, decodeCursor, encodeCursor } from "@/lib/queries";

// Ops-only views across all users. Both lists use (created_at, id) cursor pagination.

export type OpsTxn = {
  id: string; type: string; status: string; description: string; initiatedBy: string;
  amount: number; reversesId: string | null; reversedById: string | null; createdAt: string;
  legs: { walletId: string; owner: string | null; amount: number }[];
  openDisputeId: string | null;
};

type RawOpsTxn = {
  id: string; type: string; status: string; description: string; initiated_by: string; reverses_id: string | null;
  reversed_by: string | null; created_at: string | Date; amount: string; open_dispute: string | null; cursor_ts: string;
  legs: { walletId: string; owner: string | null; amount: number | string }[];
};

const clampLimit = (n?: number) => Math.min(Math.max(n ?? 25, 1), 100);

export async function listAllTransactions(opts: { cursor?: string; limit?: number; status?: string } = {}) {
  const limit = clampLimit(opts.limit);
  const c = opts.cursor ? decodeCursor(opts.cursor) : undefined;
  const rows = await db.execute<RawOpsTxn>(sql`
    select t.id, t.type, t.status, t.description, t.initiated_by, t.reverses_id, t.created_at,
      ${cursorTs(sql`t.created_at`)} as cursor_ts,
      (select r.id from transactions r where r.reverses_id = t.id) as reversed_by,
      (select d.id from disputes d where d.transaction_id = t.id and d.status = 'open') as open_dispute,
      (select coalesce(sum(e.amount), 0) from ledger_entries e where e.transaction_id = t.id and e.amount > 0)::bigint as amount,
      (select json_agg(json_build_object('walletId', e.wallet_id, 'owner', u.name, 'amount', e.amount) order by e.amount)
        from ledger_entries e join wallets w on w.id = e.wallet_id left join users u on u.id = w.user_id
        where e.transaction_id = t.id) as legs
    from transactions t
    where true
      ${opts.status ? sql`and t.status = ${opts.status}` : sql``}
      ${c ? sql`and (t.created_at, t.id) < (${c.createdAt}::timestamptz, ${c.id})` : sql``}
    order by t.created_at desc, t.id desc
    limit ${limit + 1}`);
  const items: OpsTxn[] = rows.rows.slice(0, limit).map((r) => ({
    id: r.id, type: r.type, status: r.status, description: r.description, initiatedBy: r.initiated_by,
    amount: Number(r.amount), reversesId: r.reverses_id, reversedById: r.reversed_by,
    createdAt: new Date(r.created_at).toISOString(), openDisputeId: r.open_dispute,
    legs: (r.legs ?? []).map((l) => ({ ...l, amount: Number(l.amount) })),
  }));
  const last = rows.rows[limit - 1];
  return { items, nextCursor: rows.rows.length > limit && last ? encodeCursor(last.cursor_ts, last.id) : null };
}

export type AuditRow = {
  id: string; actor: string; action: string; entity: string; entityId: string; data: unknown; createdAt: string;
};

export async function listAudit(opts: { cursor?: string; limit?: number; entity?: string } = {}) {
  const limit = clampLimit(opts.limit);
  const c = opts.cursor ? decodeCursor(opts.cursor) : undefined;
  const rows = await db.execute<{
    id: string; actor: string; action: string; entity: string; entity_id: string; data: unknown; created_at: string | Date;
    cursor_ts: string;
  }>(sql`
    select id, actor, action, entity, entity_id, data, created_at, ${cursorTs(sql`created_at`)} as cursor_ts from audit_log
    where true
      ${opts.entity ? sql`and entity = ${opts.entity}` : sql``}
      ${c ? sql`and (created_at, id) < (${c.createdAt}::timestamptz, ${c.id})` : sql``}
    order by created_at desc, id desc
    limit ${limit + 1}`);
  const items: AuditRow[] = rows.rows.slice(0, limit).map((r) => ({
    id: r.id, actor: r.actor, action: r.action, entity: r.entity, entityId: r.entity_id, data: r.data,
    createdAt: new Date(r.created_at).toISOString(),
  }));
  const last = rows.rows[limit - 1];
  return { items, nextCursor: rows.rows.length > limit && last ? encodeCursor(last.cursor_ts, last.id) : null };
}
