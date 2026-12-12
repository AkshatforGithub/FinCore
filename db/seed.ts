import { config } from "dotenv";
config({ path: [".env.local", ".env"], quiet: true });

const { db, pool } = await import("@/lib/db");
const s = await import("@/db/schema");
const { sql } = await import("drizzle-orm");

// Fixed ids so the demo, tests and docs can refer to them.
const SEED = {
  users: [
    { id: "alice", name: "Alice", role: "customer" as const },
    { id: "bob", name: "Bob", role: "customer" as const },
    { id: "ops", name: "Ops Analyst", role: "ops" as const },
  ],
  wallets: [
    { id: "w_alice_main", userId: "alice", name: "Main wallet", kind: "customer" as const },
    { id: "w_alice_savings", userId: "alice", name: "Savings", kind: "customer" as const },
    { id: "w_bob_main", userId: "bob", name: "Main wallet", kind: "customer" as const },
    { id: "sys_clearing", userId: null, name: "External clearing", kind: "external_clearing" as const },
    { id: "sys_fees", userId: null, name: "Fee income", kind: "fees" as const },
  ],
  openingBalances: { w_alice_main: 150_000, w_alice_savings: 500_000, w_bob_main: 80_000 },
};

await db.transaction(async (tx) => {
  // TRUNCATE skips the append-only row trigger, which is what a full reset needs.
  await tx.execute(sql`TRUNCATE audit_log, risk_alerts, disputes, provider_events, payment_intents,
    ledger_entries, transactions, beneficiaries, wallets, users CASCADE`);
  await tx.insert(s.users).values(SEED.users);
  await tx.insert(s.wallets).values(SEED.wallets);
  await tx.insert(s.beneficiaries).values([
    { id: "ben_alice_bob", ownerId: "alice", walletId: "w_bob_main", nickname: "Bob" },
    { id: "ben_bob_alice", ownerId: "bob", walletId: "w_alice_main", nickname: "Alice" },
  ]);
  for (const [walletId, amount] of Object.entries(SEED.openingBalances)) {
    const txnId = `txn_open_${walletId}`;
    await tx.insert(s.transactions).values({
      id: txnId, type: "topup", status: "posted", idempotencyKey: `seed-${walletId}`,
      description: "Opening balance", initiatedBy: "system",
    });
    await tx.insert(s.ledgerEntries).values([
      { id: `le_${txnId}_d`, transactionId: txnId, walletId: "sys_clearing", amount: -amount },
      { id: `le_${txnId}_c`, transactionId: txnId, walletId, amount },
    ]);
  }
});

console.log("Seeded demo users, wallets and opening balances.");
await pool.end();
