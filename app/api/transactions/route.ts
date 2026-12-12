import { z } from "zod";
import { route } from "@/lib/api";
import { requireCustomer } from "@/lib/demo-user";
import { listTransactions } from "@/lib/queries";

const query = z.object({
  status: z.enum(["pending", "posted", "failed", "reversed"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = route(async (req) => {
  const user = await requireCustomer(req);
  const params = Object.fromEntries(new URL(req.url).searchParams);
  return listTransactions(user.id, query.parse(params));
});
