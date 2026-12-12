import { count, eq, sql } from "drizzle-orm";
import { auditLog, providerEvents, riskAlerts } from "@/db/schema";
import { route } from "@/lib/api";
import { db } from "@/lib/db";
import { requireOps } from "@/lib/demo-user";
import { reconcile } from "@/lib/payments";

export const GET = route(async (req) => {
  await requireOps(req);
  const [recon, balances, [alerts], [events], [dupes]] = await Promise.all([
    reconcile(),
    db.execute<{ kind: string; balance: string; wallets: string }>(sql`
      select kind, sum(balance)::bigint as balance, count(*) as wallets from wallet_balances group by kind order by kind`),
    db.select({ n: count() }).from(riskAlerts),
    db.select({ n: count() }).from(providerEvents),
    db.select({ n: count() }).from(auditLog).where(eq(auditLog.action, "webhook.duplicate_ignored")),
  ]);
  return {
    ledger: {
      total: recon.summary.ledgerTotal,
      balanced: recon.summary.ledgerBalanced,
      byKind: balances.rows.map((r) => ({ kind: r.kind, balance: Number(r.balance), wallets: Number(r.wallets) })),
    },
    reconciliation: recon.summary,
    riskAlerts: alerts.n,
    webhooks: { received: events.n, duplicatesIgnored: dupes.n },
  };
});
