import { readJson, route } from "@/lib/api";
import { requireCustomer } from "@/lib/demo-user";
import { createTransfer, requireIdempotencyKey, transferSchema } from "@/lib/transfers";

export const POST = route(async (req) => {
  const user = await requireCustomer(req);
  const key = requireIdempotencyKey(req);
  const input = transferSchema.parse(await readJson(req));
  const { transaction, replayed } = await createTransfer(user, input, key);
  return Response.json({ transaction, replayed }, { status: replayed ? 200 : 201 });
});
