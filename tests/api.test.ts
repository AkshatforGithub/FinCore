import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "@/db/seed";
import { POST as transferPOST } from "@/app/api/transfers/route";
import { GET as txnsGET } from "@/app/api/transactions/route";
import { GET as walletsGET } from "@/app/api/wallets/route";
import { POST as benPOST } from "@/app/api/beneficiaries/route";
import { pool } from "@/lib/db";

const BASE = "http://test.local";

function req(path: string, opts: { user?: string; body?: unknown; key?: string; method?: string } = {}) {
  const headers: Record<string, string> = { cookie: `demo_user=${opts.user ?? "alice"}` };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.key) headers["idempotency-key"] = opts.key;
  return new Request(BASE + path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

const sendMoney = (body: Record<string, unknown>, key?: string, user = "alice") =>
  transferPOST(req("/api/transfers", { body, key, user }));

const toBob = { fromWalletId: "w_alice_main", beneficiaryId: "ben_alice_bob", amount: 40_000, note: "Rent" };

beforeEach(async () => {
  await seed();
});
afterAll(async () => {
  await pool.end();
});

describe("POST /api/transfers", () => {
  it("creates a transfer, and a retry with the same key replays it", async () => {
    const first = await sendMoney(toBob, "k1");
    expect(first.status).toBe(201);
    const a = await first.json();
    const again = await sendMoney(toBob, "k1");
    expect(again.status).toBe(200);
    const b = await again.json();
    expect(b.replayed).toBe(true);
    expect(b.transaction.id).toBe(a.transaction.id);

    const wallets = await (await walletsGET(req("/api/wallets"))).json();
    expect(wallets.wallets.find((w: { id: string }) => w.id === "w_alice_main").balance).toBe(110_000);
  });

  it("requires an Idempotency-Key header", async () => {
    const res = await sendMoney(toBob);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
    expect(body.error.requestId).toBeTruthy();
  });

  it("validates the body", async () => {
    for (const amount of [0, -5, 12.5, "100", 2_000_000]) {
      const res = await sendMoney({ ...toBob, amount }, `bad-${amount}`);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("returns 422 on insufficient funds", async () => {
    const res = await sendMoney({ ...toBob, amount: 150_001 }, "big");
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("INSUFFICIENT_FUNDS");
  });

  it("does not let a customer spend from someone else's wallet", async () => {
    const res = await sendMoney({ ...toBob, fromWalletId: "w_bob_main" }, "steal");
    expect(res.status).toBe(404);
    const res2 = await sendMoney({ ...toBob, beneficiaryId: "ben_bob_alice" }, "steal2");
    expect(res2.status).toBe(404);
  });

  it("blocks the ops user from making customer transfers", async () => {
    const res = await sendMoney(toBob, "ops-try", "ops");
    expect(res.status).toBe(403);
  });

  it("scopes idempotency keys per user", async () => {
    await sendMoney(toBob, "shared");
    const bob = await sendMoney(
      { fromWalletId: "w_bob_main", beneficiaryId: "ben_bob_alice", amount: 1_000 }, "shared", "bob");
    expect(bob.status).toBe(201);
  });
});

describe("GET /api/transactions", () => {
  it("labels transfers from each side and paginates", async () => {
    for (let i = 0; i < 3; i++) await sendMoney({ ...toBob, amount: 1_000 }, `p${i}`);
    const alice = await (await txnsGET(req("/api/transactions?limit=2"))).json();
    expect(alice.items).toHaveLength(2);
    expect(alice.items[0].label).toBe("To Bob");
    expect(alice.items[0].net).toBe(-1_000);
    expect(alice.nextCursor).toBeTruthy();
    const page2 = await (await txnsGET(req(`/api/transactions?limit=2&cursor=${alice.nextCursor}`))).json();
    expect(page2.items.map((t: { id: string }) => t.id)).not.toContain(alice.items[0].id);

    const bob = await (await txnsGET(req("/api/transactions?limit=1", { user: "bob" }))).json();
    expect(bob.items[0].label).toBe("From Alice");
    expect(bob.items[0].net).toBe(1_000);
  });

  it("rejects a bad status filter", async () => {
    const res = await txnsGET(req("/api/transactions?status=weird"));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/beneficiaries", () => {
  it("rejects duplicates and own wallets", async () => {
    const dup = await benPOST(req("/api/beneficiaries", { body: { walletId: "w_bob_main", nickname: "Bob again" } }));
    expect(dup.status).toBe(409);
    const own = await benPOST(req("/api/beneficiaries", { body: { walletId: "w_alice_savings", nickname: "Me" } }));
    expect(own.status).toBe(400);
  });
});
