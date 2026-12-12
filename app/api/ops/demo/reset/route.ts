import { seed } from "@/db/seed";
import { route } from "@/lib/api";
import { requireOps } from "@/lib/demo-user";

// Wipes everything and restores the seeded demo data (ops only).
export const POST = route(async (req) => {
  await requireOps(req);
  await seed();
  return { ok: true };
});
