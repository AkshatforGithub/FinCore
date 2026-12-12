import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

// No real authentication: the "Acting as" switcher stores a seeded user id in this cookie.
// This is a demo convenience, NOT security. Ownership checks still run on the server.
export const DEMO_USER_COOKIE = "demo_user";
export const DEFAULT_USER = "alice";

export type DemoUser = typeof users.$inferSelect;

function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export async function findUser(id: string): Promise<DemoUser | undefined> {
  const [u] = await db.select().from(users).where(eq(users.id, id));
  return u;
}

export async function getDemoUser(req: Request): Promise<DemoUser> {
  const id = readCookie(req.headers.get("cookie"), DEMO_USER_COOKIE) ?? DEFAULT_USER;
  const user = await findUser(id);
  if (!user) throw new AppError("UNKNOWN_USER", "Unknown demo user; pick one in the Acting as menu", 401);
  return user;
}

export async function requireCustomer(req: Request): Promise<DemoUser> {
  const user = await getDemoUser(req);
  if (user.role !== "customer") throw new AppError("FORBIDDEN", "Switch to a customer to use this", 403);
  return user;
}

export async function requireOps(req: Request): Promise<DemoUser> {
  const user = await getDemoUser(req);
  if (user.role !== "ops") throw new AppError("FORBIDDEN", "Only the ops user can do this", 403);
  return user;
}
