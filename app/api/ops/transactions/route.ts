import { z } from "zod";
import { route } from "@/lib/api";
import { requireOps } from "@/lib/demo-user";
import { listAllTransactions } from "@/lib/ops-queries";

const query = z.object({
  status: z.enum(["pending", "posted", "failed", "reversed"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = route(async (req) => {
  await requireOps(req);
  return listAllTransactions(query.parse(Object.fromEntries(new URL(req.url).searchParams)));
});
