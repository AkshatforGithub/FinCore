import { route } from "@/lib/api";
import { requireCustomer } from "@/lib/demo-user";
import { getTransaction } from "@/lib/queries";

export const GET = route(async (req, _ctx, { params }: RouteContext<"/api/transactions/[id]">) => {
  const user = await requireCustomer(req);
  const { id } = await params;
  return { transaction: await getTransaction(user.id, id) };
});
