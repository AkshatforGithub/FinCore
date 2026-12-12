import { readJson, route } from "@/lib/api";
import { requireOps } from "@/lib/demo-user";
import { decideDispute, decideSchema } from "@/lib/disputes";

// Resolve (optionally reversing the transaction) or reject an open dispute.
export const POST = route(async (req, _ctx, { params }: RouteContext<"/api/ops/disputes/[id]">) => {
  const ops = await requireOps(req);
  const { id } = await params;
  return { dispute: await decideDispute(ops, id, decideSchema.parse(await readJson(req))) };
});
