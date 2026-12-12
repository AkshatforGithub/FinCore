import { and, eq } from "drizzle-orm";
import { beneficiaries } from "@/db/schema";
import { route } from "@/lib/api";
import { db } from "@/lib/db";
import { requireCustomer } from "@/lib/demo-user";
import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/ledger";

export const DELETE = route(async (req, _ctx, { params }: RouteContext<"/api/beneficiaries/[id]">) => {
  const user = await requireCustomer(req);
  const { id } = await params;
  const deleted = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(beneficiaries)
      .where(and(eq(beneficiaries.id, id), eq(beneficiaries.ownerId, user.id)))
      .returning();
    if (rows.length) await writeAudit(tx, { actor: user.id, action: "beneficiary.removed", entity: "beneficiary", entityId: id });
    return rows.length;
  });
  if (!deleted) throw new AppError("NOT_FOUND", "Beneficiary not found", 404);
  return new Response(null, { status: 204 });
});
