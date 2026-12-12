import { config } from "dotenv";
config({ path: [".env.local", ".env"], quiet: true });

import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import ws from "ws";

neonConfig.webSocketConstructor = ws;
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL });
async function main() {
  try {
    await migrate(drizzle(pool), { migrationsFolder: "./db/migrations" });
    console.log("Migrations applied.");
  } finally {
    await pool.end();
  }
}
main();
