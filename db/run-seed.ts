import { config } from "dotenv";
config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  // Imported after dotenv so DATABASE_URL is set when the db client loads.
  const { seed } = await import("@/db/seed");
  const { pool } = await import("@/lib/db");
  await seed();
  console.log("Seeded demo users, wallets and opening balances.");
  await pool.end();
}
main();
