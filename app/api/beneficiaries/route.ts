import { eq } from "drizzle-orm";
import { z } from "zod";
import { beneficiaries, wallets } from "@/db/schema";
import { readJson, route } from "@/lib/api";
import { db } from "@/lib/db";
import { requireCustomer } from "@/lib/demo-user";
import { AppError, isUniqueViolation } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { writeAudit } from "@/lib/ledger";
import { listBeneficiaries } from "@/lib/queries";

export const GET = route(async (req) => {
  const user = await requireCustomer(req);
  return { beneficiaries: await listBeneficiaries(user.id) };
});

const createSchema = z.object({
  walletId: z.string().trim().min(1, "wallet id is required"),
  nickname: z.string().trim().min(1, "nickname is required").max(40),
});

export const POST = route(async (req) => {
  const user = await requireCustomer(req);
  const input = createSchema.parse(await readJson(req));
  const [target] = await db.select().from(wallets).where(eq(wallets.id, input.walletId));
  if (!target || target.kind !== "customer") throw new AppError("WALLET_NOT_FOUND", "No customer wallet with that id", 404);
  if (target.userId === user.id) throw new AppError("OWN_WALLET", "That wallet is already yours");
  const id = newId("ben");
  try {
    await db.transaction(async (tx) => {
      await tx.insert(beneficiaries).values({ id, ownerId: user.id, walletId: target.id, nickname: input.nickname });
      await writeAudit(tx, { actor: user.id, action: "beneficiary.added", entity: "beneficiary", entityId: id, data: input });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("DUPLICATE_BENEFICIARY", "You already saved that wallet", 409);
    throw err;
  }
  return Response.json({ id }, { status: 201 });
});
