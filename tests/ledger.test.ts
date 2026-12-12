import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "@/db/seed";
import { ledgerEntries, transactions } from "@/db/schema";
import { db, pool } from "@/lib/db";
import { ledgerTotal, postTransaction, reverseTransaction, walletBalance } from "@/lib/ledger";

const transfer = (amount: number, key: string) =>
  postTransaction({
    type: "transfer",
    idempotencyKey: key,
    initiatedBy: "alice",
    legs: [
      { walletId: "w_alice_main", amount: -amount },
      { walletId: "w_bob_main", amount },
    ],
  });

beforeEach(async () => {
  await seed(); // Alice main = $1,500.00, Bob main = $800.00
});

afterAll(async () => {
  await pool.end();
});

describe("postTransaction", () => {
  it("moves money and keeps the ledger balanced", async () => {
    const { transaction, replayed } = await transfer(40_000, "t-1");
    expect(replayed).toBe(false);
    expect(transaction.status).toBe("posted");
    expect(await walletBalance("w_alice_main")).toBe(110_000);
    expect(await walletBalance("w_bob_main")).toBe(120_000);
    expect(await ledgerTotal()).toBe(0);
  });

  it("rejects an overdraft and writes nothing", async () => {
    await expect(transfer(150_001, "t-over")).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });
    expect(await walletBalance("w_alice_main")).toBe(150_000);
    const rows = await db.select().from(transactions).where(eq(transactions.idempotencyKey, "t-over"));
    expect(rows).toHaveLength(0);
  });

  it("rejects unbalanced or invalid legs", async () => {
    await expect(
      postTransaction({
        type: "transfer", idempotencyKey: "bad", initiatedBy: "alice",
        legs: [{ walletId: "w_alice_main", amount: -100 }, { walletId: "w_bob_main", amount: 99 }],
      }),
    ).rejects.toMatchObject({ code: "UNBALANCED" });
    await expect(transfer(10.5, "frac")).rejects.toMatchObject({ code: "INVALID_AMOUNT" });
  });

  it("returns the original result for a repeated idempotency key", async () => {
    const first = await transfer(10_000, "same-key");
    const again = await Promise.all([1, 2, 3, 4].map(() => transfer(10_000, "same-key")));
    for (const r of again) {
      expect(r.replayed).toBe(true);
      expect(r.transaction.id).toBe(first.transaction.id);
    }
    expect(await walletBalance("w_alice_main")).toBe(140_000);
  });

  it("never overdraws under 20 concurrent transfers", async () => {
    // $1,500 balance, 20 x $100 attempts: exactly 15 can succeed.
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => transfer(10_000, `race-${i}`)),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const failed = results.filter(
      (r) => r.status === "rejected" && (r.reason as { code?: string }).code === "INSUFFICIENT_FUNDS",
    ).length;
    expect(ok).toBe(15);
    expect(failed).toBe(5);
    expect(await walletBalance("w_alice_main")).toBe(0);
    expect(await ledgerTotal()).toBe(0);
  }, 180_000); // transfers on one wallet queue behind its row lock; slow over a long network link
});

describe("reverseTransaction", () => {
  it("restores balances once and rejects a second reversal", async () => {
    const { transaction } = await transfer(25_000, "to-reverse");
    const rev = await reverseTransaction(transaction.id, "ops");
    expect(rev.transaction.type).toBe("reversal");
    expect(await walletBalance("w_alice_main")).toBe(150_000);
    const [orig] = await db.select().from(transactions).where(eq(transactions.id, transaction.id));
    expect(orig.status).toBe("reversed");
    await expect(reverseTransaction(transaction.id, "ops")).rejects.toMatchObject({ code: "ALREADY_REVERSED" });
    expect(await ledgerTotal()).toBe(0);
  });
});

describe("database guarantees", () => {
  it("blocks UPDATE and DELETE on ledger entries", async () => {
    await expect(db.update(ledgerEntries).set({ amount: 1 })).rejects.toThrow();
    await expect(db.delete(ledgerEntries)).rejects.toThrow();
  });

  it("refuses to commit an unbalanced transaction written directly", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(transactions).values({
          id: "txn_raw", type: "transfer", status: "posted", idempotencyKey: "raw", initiatedBy: "test",
        });
        await tx.insert(ledgerEntries).values({ id: "le_raw", transactionId: "txn_raw", walletId: "w_bob_main", amount: 500 });
      }),
    ).rejects.toThrow();
    const [row] = await db.execute<{ n: string }>(sql`select count(*) as n from transactions where id = 'txn_raw'`).then((r) => r.rows);
    expect(Number(row.n)).toBe(0);
  });
});
