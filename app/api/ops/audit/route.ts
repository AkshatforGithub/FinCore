import { z } from "zod";
import { route } from "@/lib/api";
import { requireOps } from "@/lib/demo-user";
import { listAudit } from "@/lib/ops-queries";

const query = z.object({
  entity: z.enum(["transaction", "dispute", "payment_intent", "provider_event"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = route(async (req) => {
  await requireOps(req);
  return listAudit(query.parse(Object.fromEntries(new URL(req.url).searchParams)));
});
