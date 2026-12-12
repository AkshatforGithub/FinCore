import { asc } from "drizzle-orm";
import { z } from "zod";
import { users } from "@/db/schema";
import { readJson, route } from "@/lib/api";
import { db } from "@/lib/db";
import { DEMO_USER_COOKIE, findUser } from "@/lib/demo-user";
import { AppError } from "@/lib/errors";

// Lists the seeded users for the "Acting as" menu.
export const GET = route(async () => ({
  users: await db.select().from(users).orderBy(asc(users.role), asc(users.name)),
}));

// Switches the acting user by setting the demo cookie. Not authentication.
export const POST = route(async (req) => {
  const { userId } = z.object({ userId: z.string().min(1) }).parse(await readJson(req));
  const user = await findUser(userId);
  if (!user) throw new AppError("UNKNOWN_USER", "Unknown demo user", 404);
  const res = Response.json({ user });
  res.headers.append("set-cookie", `${DEMO_USER_COOKIE}=${encodeURIComponent(user.id)}; Path=/; SameSite=Lax; Max-Age=2592000`);
  return res;
});
