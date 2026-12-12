import { z } from "zod";
import { readJson, route } from "@/lib/api";
import { requireOps } from "@/lib/demo-user";
import { reverseTransaction } from "@/lib/ledger";

const body = z.object({ reason: z.string().trim().min(3, "Give a reason").max(200) });

// Reverse a posted transaction. Safe to retry: a second attempt returns 409 ALREADY_REVERSED.
export const POST = route(async (req, _ctx, { params }: RouteContext<"/api/ops/transactions/[id]/reverse">) => {
  const ops = await requireOps(req);
  const { id } = await params;
  const { reason } = body.parse(await readJson(req));
  const result = await reverseTransaction(id, ops.id, `Reversal: ${reason}`);
  return Response.json(result, { status: 201 });
});
