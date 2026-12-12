import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";
import * as schema from "@/db/schema";

// WebSocket pool (not the HTTP driver) so we get real interactive transactions
// and SELECT ... FOR UPDATE row locks.
neonConfig.webSocketConstructor = ws;

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

const globalForDb = globalThis as unknown as { pool?: Pool };
export const pool = globalForDb.pool ?? new Pool({ connectionString: url });
if (process.env.NODE_ENV !== "production") globalForDb.pool = pool;
// Neon can drop idle connections. Without a listener the pool's 'error' event crashes the process;
// the pool discards the broken client and opens a new one on the next query.
if (pool.listenerCount("error") === 0) {
  pool.on("error", (err: Error) =>
    console.log(JSON.stringify({ level: "warn", msg: "idle db connection dropped", error: String(err) })));
}

export const db = drizzle(pool, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
