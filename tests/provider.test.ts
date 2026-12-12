import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "@/db/seed";
import { POST as topupPOST } from "@/app/api/topups/route";
import { POST as simulatePOST } from "@/app/api/provider/simulate/route";
import { POST as webhookPOST } from "@/app/api/webhooks/provider/route";
import { GET as reconGET } from "@/app/api/ops/reconciliation/route";
import { GET as overviewGET } from "@/app/api/ops/overview/route";
import { POST as transferPOST } from "@/app/api/transfers/route";
import { pool } from "@/lib/db";
import { ledgerTotal, walletBalance } from "@/lib/ledger";
import { SIGNATURE_HEADER, signPayload, verifySignature } from "@/lib/provider";

const BASE = "http://test.local";

function req(path: string, opts: { user?: string; body?: unknown; key?: string } = {}) {
  const headers: Record<string, string> = { cookie: `demo_user=${opts.user ?? "alice"}` };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.key) headers["idempotency-key"] = opts.key;
  return new Request(BASE + path, {
    method: opts.body !== undefined ? "POST" : "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

async function newTopup(amount = 20_000, key = crypto.randomUUID(), user = "alice", walletId = "w_alice_main") {
  const res = await topupPOST(req("/api/topups", { body: { walletId, amount }, key, user }));
  expect(res.status).toBeLessThan(300);
  return (await res.json()).intent as { id: string; status: string };
}

async function sim(intentId: string, action: string, extra: Record<string, unknown> = {}, user = "ops") {
  const res = await simulatePOST(req("/api/provider/simulate", { body: { intentId, action, ...extra }, user }));
  return { status: res.status, body: await res.json() };
}

async function recon() {
  return (await (await reconGET(req("/api/ops/reconciliation", { user: "ops" }))).json());
}

beforeEach(async () => {
  await seed();
});
afterAll(async () => {
  await pool.end();
});

describe("webhook signatures", () => {
  const body = JSON.stringify({ hello: "world" });

  it("accepts a fresh, correct signature", () => {
    expect(() => verifySignature(body, signPayload(body))).not.toThrow();
  });

  it("rejects a tampered body, a stale timestamp and a missing header", () => {
    expect(() => verifySignature(body + " ", signPayload(body))).toThrow(/does not match/);
    expect(() => verifySignature(body, signPayload(body, Math.floor(Date.now() / 1000) - 3600))).toThrow(/window/);
    expect(() => verifySignature(body, null)).toThrow(/Missing/);
    expect(() => verifySignature(body, "t=1,v1=zz")).toThrow(/Missing or malformed/);
  });

  it("the HTTP route rejects unsigned events with 401", async () => {
    const intent = await newTopup();
    const event = { id: "evt_x", type: "payment.succeeded", created: 0, data: { intentId: intent.id } };
    const res = await webhookPOST(new Request(`${BASE}/api/webhooks/provider`, {
      method: "POST", body: JSON.stringify(event), headers: { [SIGNATURE_HEADER]: "t=1,v1=" + "0".repeat(64) },
    }));
    expect(res.status).toBe(401);
    expect(await walletBalance("w_alice_main")).toBe(150_000);
  });

  it("the HTTP route accepts a signed event and credits the wallet", async () => {
    const intent = await newTopup(5_000);
    const raw = JSON.stringify({ id: "evt_http", type: "payment.succeeded", created: 0, data: { intentId: intent.id, amount: 5_000 } });
    const send = () => webhookPOST(new Request(`${BASE}/api/webhooks/provider`, {
      method: "POST", body: raw, headers: { [SIGNATURE_HEADER]: signPayload(raw), "content-type": "application/json" },
    }));
    const first = await (await send()).json();
    expect(first.duplicate).toBe(false);
    const second = await (await send()).json();
    expect(second.duplicate).toBe(true);
    expect(await walletBalance("w_alice_main")).toBe(155_000);
  });

  it("simulated bad signatures change nothing", async () => {
    const intent = await newTopup();
    for (const signature of ["invalid", "stale"]) {
      const { body } = await sim(intent.id, "succeed", { signature });
      expect(body.deliveries[0].ok).toBe(false);
    }
    expect(await walletBalance("w_alice_main")).toBe(150_000);
  });
});

describe("top-ups", () => {
  it("creating an intent is idempotent and does not touch the ledger", async () => {
    const a = await newTopup(20_000, "same");
    const b = await newTopup(20_000, "same");
    expect(b.id).toBe(a.id);
    expect(a.status).toBe("created");
    expect(await walletBalance("w_alice_main")).toBe(150_000);
  });

  it("rejects top-ups into someone else's wallet", async () => {
    const res = await topupPOST(req("/api/topups", { body: { walletId: "w_bob_main", amount: 100 }, key: "x" }));
    expect(res.status).toBe(404);
  });

  it("credits once even when the success webhook is delivered 3 times at once", async () => {
    const intent = await newTopup(20_000);
    const { body } = await sim(intent.id, "succeed", { deliveries: 3 });
    const applied = body.deliveries.filter((d: { duplicate: boolean }) => !d.duplicate);
    expect(applied).toHaveLength(1);
    expect(body.deliveries.every((d: { ok: boolean }) => d.ok)).toBe(true);

    // A later redelivery of the same event is also ignored.
    const replay = await sim(intent.id, "replay");
    expect(replay.body.deliveries[0].duplicate).toBe(true);

    expect(await walletBalance("w_alice_main")).toBe(170_000);
    expect(await walletBalance("sys_clearing")).toBe(-750_000);
    expect(await ledgerTotal()).toBe(0);
  });

  it("a failed payment posts nothing, and a late success for it is ignored", async () => {
    const intent = await newTopup();
    const failed = await sim(intent.id, "fail");
    expect(failed.body.deliveries[0].intentStatus).toBe("failed");
    const late = await sim(intent.id, "succeed");
    expect(late.body.deliveries[0].outcome).toMatch(/^ignored/);
    expect(await walletBalance("w_alice_main")).toBe(150_000);
    // The provider contradicted itself (failed, then succeeded): the ledger stays untouched,
    // and reconciliation flags it so ops can check whether money was actually captured.
    const r = await recon();
    expect(r.items[0].status).toBe("break");
  });

  it("a failed payment reconciles as matched", async () => {
    const intent = await newTopup();
    await sim(intent.id, "fail");
    const r = await recon();
    expect(r.items[0]).toMatchObject({ status: "matched", ledgerNet: 0 });
  });

  it("customers can only drive the provider for their own intents", async () => {
    const intent = await newTopup();
    expect((await sim(intent.id, "succeed", {}, "bob")).status).toBe(404);
    expect((await sim(intent.id, "succeed", {}, "alice")).status).toBe(200);
  });
});

describe("settlement and reconciliation", () => {
  it("matches after settlement, and flags a short settlement as a break", async () => {
    const ok = await newTopup(10_000);
    await sim(ok.id, "succeed");
    let r = await recon();
    expect(r.items[0].status).toBe("pending");
    await sim(ok.id, "settle");

    const short = await newTopup(10_000);
    await sim(short.id, "succeed");
    await sim(short.id, "settle_short");

    r = await recon();
    const byId = Object.fromEntries(r.items.map((i: { intentId: string }) => [i.intentId, i]));
    expect(byId[ok.id].status).toBe("matched");
    expect(byId[short.id].status).toBe("break");
    expect(byId[short.id].providerAmount).toBe(9_900);
    expect(r.summary).toMatchObject({ matched: 1, breaks: 1, ledgerBalanced: true });
  });

  it("a failed settlement reverses the top-up exactly once", async () => {
    const intent = await newTopup(30_000);
    await sim(intent.id, "succeed");
    expect(await walletBalance("w_alice_main")).toBe(180_000);

    const { body } = await sim(intent.id, "settlement_failed", { deliveries: 2 });
    expect(body.deliveries.filter((d: { duplicate: boolean }) => !d.duplicate)).toHaveLength(1);
    expect(await walletBalance("w_alice_main")).toBe(150_000);
    expect(await ledgerTotal()).toBe(0);

    const again = await sim(intent.id, "settlement_failed");
    expect(again.body.deliveries[0].outcome).toMatch(/^ignored/);
    expect(await walletBalance("w_alice_main")).toBe(150_000);

    const r = await recon();
    expect(r.items[0]).toMatchObject({ status: "matched", intentStatus: "failed", ledgerNet: 0 });
  });

  it("if the money was already spent, the reversal is blocked and reconciliation shows a break", async () => {
    const intent = await newTopup(30_000, "k", "bob", "w_bob_main");
    await sim(intent.id, "succeed");
    // Bob spends everything he has, including the top-up.
    const spend = await transferPOST(req("/api/transfers", {
      user: "bob", key: "spend",
      body: { fromWalletId: "w_bob_main", beneficiaryId: "ben_bob_alice", amount: 110_000 },
    }));
    expect(spend.status).toBe(201);

    const { body } = await sim(intent.id, "settlement_failed");
    expect(body.deliveries[0].outcome).toMatch(/reversal blocked/);
    expect(await walletBalance("w_bob_main")).toBe(0);

    const r = await recon();
    expect(r.items[0].status).toBe("break");
    const overview = await (await overviewGET(req("/api/ops/overview", { user: "ops" }))).json();
    expect(overview.ledger.balanced).toBe(true);
    expect(overview.reconciliation.breaks).toBe(1);
  });

  it("ops endpoints are ops-only", async () => {
    expect((await reconGET(req("/api/ops/reconciliation"))).status).toBe(403);
  });
});
