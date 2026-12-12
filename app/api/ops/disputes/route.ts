import { z } from "zod";
import { route } from "@/lib/api";
import { requireOps } from "@/lib/demo-user";
import { listAllDisputes } from "@/lib/disputes";

const query = z.object({ status: z.enum(["open", "resolved", "rejected"]).optional() });

export const GET = route(async (req) => {
  await requireOps(req);
  const { status } = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  return { disputes: await listAllDisputes(status) };
});
