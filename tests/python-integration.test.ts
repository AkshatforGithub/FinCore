import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seed } from "@/db/seed";
import { riskAlerts } from "@/db/schema";
import { POST as transferPOST } from "@/app/api/transfers/route";
import { GET as statementGET } from "@/app/api/statements/route";
import { db, pool } from "@/lib/db";
import { ledgerTotal, walletBalance } from "@/lib/ledger";

// The Python service is faked with a mocked fetch so these tests are deterministic.
function fakePy(handlers: Record<string, (body: Record<string, unknown>) => unknown>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname.replace("/api/py", "");
    const handler = handlers[path];
    if (!handler) return new Response("not found", { status: 404 });
    return Response.json(handler(JSON.parse(String(init?.body ?? "{}"))));
  });
}

const send = (amount: number, key: string) =>
  transferPOST(new Request("http://test.local/api/transfers", {
    method: "POST",
    headers: { cookie: "demo_user=alice", "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ fromWalletId: "w_alice_main", beneficiaryId: "ben_alice_bob", amount }),
  }));

beforeEach(async () => { await seed(); });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await pool.end(); });

describe("transfers with the calculation service", () => {
  it("charges the quoted fee into the fee wallet", async () => {
    fakePy({ "/fees": () => ({ fee: 120 }), "/risk/score": () => ({ score: 0, reasons: [], flagged: false }) });
    const res = await send(40_000, "fee-1");
    expect(res.status).toBe(201);
    expect((await res.json()).fee).toBe(120);
    expect(await walletBalance("w_alice_main")).toBe(150_000 - 40_120);
    expect(await walletBalance("w_bob_main")).toBe(120_000);
    expect(await walletBalance("sys_fees")).toBe(120);
    expect(await ledgerTotal()).toBe(0);
  });

  it("waives the fee when the service is down", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    const body = await (await send(40_000, "fee-down")).json();
    expect(body.fee).toBe(0);
    expect(body.feeWaived).toBe(true);
    expect(await walletBalance("w_alice_main")).toBe(110_000);
  });

  it("stores a risk alert when the transfer is flagged", async () => {
    fakePy({
      "/fees": () => ({ fee: 0 }),
      "/risk/score": () => ({ score: 75, reasons: ["amount is 9.0x this customer's average"], flagged: true }),
    });
    const { transaction } = await (await send(90_000, "risky")).json();
    const alerts = await db.select().from(riskAlerts).where(eq(riskAlerts.transactionId, transaction.id));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].score).toBe(75);
  });

  it("returns 503 for statements when the service is down", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    const res = await statementGET(new Request(
      "http://test.local/api/statements?walletId=w_alice_main&period=2026-12", { headers: { cookie: "demo_user=alice" } }));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("STATEMENT_UNAVAILABLE");
  });

  it("does not let a customer read another customer's statement", async () => {
    const res = await statementGET(new Request(
      "http://test.local/api/statements?walletId=w_bob_main&period=2026-12", { headers: { cookie: "demo_user=alice" } }));
    expect(res.status).toBe(404);
  });
});
