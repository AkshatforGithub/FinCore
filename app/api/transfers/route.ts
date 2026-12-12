import { readJson, route } from "@/lib/api";
import { requireCustomer } from "@/lib/demo-user";
import { createTransfer, requireIdempotencyKey, transferSchema } from "@/lib/transfers";

export const POST = route(async (req, { requestId }) => {
  const user = await requireCustomer(req);
  const key = requireIdempotencyKey(req);
  const input = transferSchema.parse(await readJson(req));
  const result = await createTransfer(user, input, key, requestId);
  return Response.json(result, { status: result.replayed ? 200 : 201 });
});
