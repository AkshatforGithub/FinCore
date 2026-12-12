import { route } from "@/lib/api";
import { getDemoUser } from "@/lib/demo-user";
import { listWallets } from "@/lib/queries";

export const GET = route(async (req) => {
  const user = await getDemoUser(req);
  return { user, wallets: user.role === "customer" ? await listWallets(user.id) : [] };
});
