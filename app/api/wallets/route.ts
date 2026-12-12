import { route } from "@/lib/api";
import { requireCustomer } from "@/lib/demo-user";
import { listWallets } from "@/lib/queries";

export const GET = route(async (req) => {
  const user = await requireCustomer(req);
  return { wallets: await listWallets(user.id) };
});
