import { route } from "@/lib/api";
import { requireOps } from "@/lib/demo-user";
import { listProviderEvents } from "@/lib/payments";

export const GET = route(async (req) => {
  await requireOps(req);
  return { events: await listProviderEvents() };
});
