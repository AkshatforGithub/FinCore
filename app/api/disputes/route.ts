import { readJson, route } from "@/lib/api";
import { requireCustomer } from "@/lib/demo-user";
import { listOwnDisputes, openDispute, openDisputeSchema } from "@/lib/disputes";

export const GET = route(async (req) => {
  const user = await requireCustomer(req);
  return { disputes: await listOwnDisputes(user.id) };
});

export const POST = route(async (req) => {
  const user = await requireCustomer(req);
  const dispute = await openDispute(user, openDisputeSchema.parse(await readJson(req)));
  return Response.json({ dispute }, { status: 201 });
});
