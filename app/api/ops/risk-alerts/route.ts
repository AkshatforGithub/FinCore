import { desc, eq } from "drizzle-orm";
import { riskAlerts, users, wallets } from "@/db/schema";
import { route } from "@/lib/api";
import { db } from "@/lib/db";
import { requireOps } from "@/lib/demo-user";

export const GET = route(async (req) => {
  await requireOps(req);
  const alerts = await db
    .select({
      id: riskAlerts.id, walletId: riskAlerts.walletId, transactionId: riskAlerts.transactionId,
      score: riskAlerts.score, reasons: riskAlerts.reasons, createdAt: riskAlerts.createdAt, ownerName: users.name,
    })
    .from(riskAlerts)
    .innerJoin(wallets, eq(wallets.id, riskAlerts.walletId))
    .innerJoin(users, eq(users.id, wallets.userId))
    .orderBy(desc(riskAlerts.createdAt))
    .limit(100);
  return { alerts };
});
