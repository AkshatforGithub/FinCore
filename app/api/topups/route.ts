import { readJson, route } from "@/lib/api";
import { requireCustomer } from "@/lib/demo-user";
import { createTopup, listOwnTopups, topupSchema } from "@/lib/payments";
import { requireIdempotencyKey } from "@/lib/transfers";

export const GET = route(async (req) => {
  const user = await requireCustomer(req);
  return { topups: await listOwnTopups(user.id) };
});

export const POST = route(async (req) => {
  const user = await requireCustomer(req);
  const key = requireIdempotencyKey(req);
  const input = topupSchema.parse(await readJson(req));
  const result = await createTopup(user, input, key);
  return Response.json(result, { status: result.replayed ? 200 : 201 });
});
