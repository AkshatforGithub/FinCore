import { readJson, route } from "@/lib/api";
import { getDemoUser } from "@/lib/demo-user";
import { simulate, simulateSchema } from "@/lib/payments";

// The fake payment provider: signs an event and delivers it to the webhook handler.
// Customers may drive their own intents; ops may drive any.
export const POST = route(async (req) => {
  const user = await getDemoUser(req);
  return simulate(user, simulateSchema.parse(await readJson(req)));
});
